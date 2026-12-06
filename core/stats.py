"""
数据库统计核心门面与异步批量写入模块。

职责拆分说明：
- 表结构定义、索引常量与启动迁移 -> core.stats_schema
- 模型价格解析与缓存折扣计算 -> core.stats_pricing
- Token 用量查询、历史费用累计与付费 Key 状态同步 -> core.stats_queries
- 请求统计与渠道统计的固定容量缓冲与单消费者批量落库 -> 本文件（core.stats）

本模块统一重新导出上述子模块的全部公开与内部符号，保证外部导入及测试 monkeypatch 完全兼容。
"""

import asyncio
from asyncio import Semaphore
from collections import deque
from datetime import datetime
import json
from typing import Any, Optional

from sqlalchemy import insert

from core.d1_client import format_d1_datetime
from core.env import env_bool
from core.log_config import logger
from db import (
    AdminUser,
    AppConfig,
    Base,
    ChannelStat,
    DB_TYPE,
    DISABLE_DATABASE,
    RequestPayload,
    RequestStat,
    async_session_scope,
    db_engine,
)

from core.stats_schema import (
    CHANNEL_STATS_PROVIDER_MODEL_TIMESTAMP_SUCCESS_INDEX_SQL,
    CHANNEL_STATS_PROVIDER_TIMESTAMP_KEY_SUCCESS_REQUEST_INDEX_SQL,
    CHANNEL_STATS_TS_PROVIDER_SUCCESS_INDEX_SQL,
    D1_TEXT_STAT_COLUMNS,
    PROMPT_CACHE_STAT_COLUMNS,
    REQUEST_STATS_DASHBOARD_COVER_INDEX_SQL,
    REQUEST_STATS_MODEL_TIMESTAMP_INDEX_SQL,
    REQUEST_STATS_REQUEST_ID_TOKEN_INDEX_SQL,
    REQUEST_STATS_TS_ENDPOINT_INDEX_SQL,
    REQUEST_STATS_TS_PROVIDER_MODEL_INDEX_SQL,
    STATS_PERFORMANCE_INDEX_SQLS,
    _create_tables_d1,
    _get_default_sql,
    create_tables,
)
from core.stats_pricing import (
    _apply_cached_prompt_price,
    _match_model_price,
    _parse_price_str,
    _unpack_model_prices,
    get_current_model_prices,
)
from core.stats_queries import (
    _query_token_usage_d1,
    compute_total_cost_from_db,
    get_usage_data,
    key_history_filter,
    key_history_patterns,
    key_history_sql,
    query_token_usage,
    update_paid_api_keys_states,
)

# SQLite 写入重试配置
SQLITE_MAX_RETRIES = 3
SQLITE_RETRY_DELAY = 0.5  # 初始重试延迟（秒）

_stats_buffer: deque = deque(maxlen=10000)
_stats_consumer_started = False
_stats_flush_event: asyncio.Event | None = None
_STATS_BATCH_SIZE = 100
_STATS_FLUSH_INTERVAL = 1.0

_RAW_PAYLOAD_CONTENT_FIELDS = (
    "request_headers",
    "request_body",
    "upstream_request_headers",
    "upstream_request_body",
    "upstream_response_headers",
    "upstream_response_body",
    "response_body",
    "retry_path",
)
_REQUEST_STAT_WRITE_COLUMNS = tuple(
    column.key
    for column in RequestStat.__table__.columns
    if column.key != "id" and column.key not in _RAW_PAYLOAD_CONTENT_FIELDS
)

is_debug = env_bool("DEBUG", False)

_db_type = (DB_TYPE or "sqlite").lower()
if _db_type == "sqlite":
    db_semaphore = Semaphore(1)
    logger.info("Database semaphore configured for SQLite (1 concurrent writer).")
elif _db_type == "d1":
    db_semaphore = Semaphore(20)
    logger.info("Database semaphore configured for D1 (20 concurrent writers).")
else:
    db_semaphore = Semaphore(50)
    if _db_type == "mysql":
        logger.info("Database semaphore configured for TiDB/MySQL (50 concurrent writers).")
    else:
        logger.info("Database semaphore configured for PostgreSQL (50 concurrent writers).")


# ============== 统计写入 ==============

def enqueue_stats(current_info: dict, app=None, get_model_prices_func=None) -> None:
    """将请求统计放入 buffer，由常驻 consumer 批量写入。"""
    try:
        if current_info.get("success") and current_info.get("model"):
            if get_model_prices_func:
                price_result = get_model_prices_func(current_info["model"])
            elif app:
                price_result = get_current_model_prices(
                    app, current_info["model"], provider_name=current_info.get("provider")
                )
            else:
                price_result = 0.0, 0.0, 0.0
            prompt_price, completion_price, cached_price = _unpack_model_prices(price_result)
            current_info["prompt_price"] = prompt_price
            current_info["completion_price"] = completion_price
            _apply_cached_prompt_price(current_info, prompt_price, cached_price)
    except Exception:
        pass

    try:
        from core.key_pool import provider_api_circular_list
        _prov_name = current_info.get("provider_id") or current_info.get("provider")
        _used_key = current_info.get("_used_api_key")
        _tok_total = (current_info.get("total_tokens") or 0) or (
            (current_info.get("prompt_tokens") or 0) + (current_info.get("completion_tokens") or 0)
        )
        if _prov_name and _used_key and _tok_total > 0:
            _clist = provider_api_circular_list.get(_prov_name)
            if _clist is not None:
                _clist.record_token_usage(_used_key, current_info.get("model") or "default", int(_tok_total))
    except Exception:
        pass

    _record_quota_usage_from_info(current_info, app, current_info.get('api_key'))
    if DISABLE_DATABASE:
        return
    queued_info = current_info.copy()
    if 'key_ancestor_ids' in queued_info:
        queued_info['key_ancestor_ids'] = json.dumps(queued_info['key_ancestor_ids'], separators=(',', ':'))
    if 'key_ancestor_keys' in queued_info:
        queued_info['key_ancestor_keys'] = list(queued_info['key_ancestor_keys'])
    _stats_buffer.append((queued_info, app))
    _ensure_stats_consumer_started()
    if len(_stats_buffer) >= _STATS_BATCH_SIZE and _stats_flush_event is not None:
        _stats_flush_event.set()


def _record_quota_usage_from_info(current_info: dict, app, check_key: str) -> None:
    """把 request_stats 快照同步写入 QuotaRegistry。"""
    quota_registry = getattr(app.state, 'quota_registry', None) if app else None
    if not quota_registry or not check_key:
        return

    tokens_in = current_info.get('prompt_tokens') or 0
    tokens_out = current_info.get('completion_tokens') or 0
    total_tokens = current_info.get('total_tokens') or (tokens_in + tokens_out)
    cost = (
        tokens_in * (current_info.get('prompt_price') or 0)
        + tokens_out * (current_info.get('completion_price') or 0)
    ) / 1_000_000
    model = current_info.get('model') or 'default'
    client_ip = current_info.get('client_ip') or ''
    if cost > 0 or total_tokens > 0 or tokens_in > 0 or tokens_out > 0:
        quota_registry.record_usage(
            check_key,
            model,
            cost=cost,
            tokens=total_tokens,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            client_ip=client_ip,
            ancestor_keys=current_info.get('key_ancestor_keys'),
            api_key_id=current_info.get('api_key_id'),
            ancestor_ids=current_info.get('key_ancestor_ids'),
        )


def _ensure_stats_consumer_started() -> None:
    """确保 request stats 常驻 consumer 已经启动。"""
    global _stats_consumer_started, _stats_flush_event
    if _stats_consumer_started:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    _stats_flush_event = asyncio.Event()
    loop.create_task(_stats_consumer())
    _stats_consumer_started = True


async def _stats_consumer() -> None:
    """常驻后台任务：定时或攒满批次时批量写入 request_stats。"""
    global _stats_consumer_started, _stats_flush_event
    try:
        while True:
            try:
                if _stats_flush_event is None:
                    await asyncio.sleep(_STATS_FLUSH_INTERVAL)
                else:
                    await asyncio.wait_for(
                        _stats_flush_event.wait(),
                        timeout=_STATS_FLUSH_INTERVAL,
                    )
                    _stats_flush_event.clear()
            except asyncio.TimeoutError:
                pass

            if not _stats_buffer:
                continue

            batch = []
            while _stats_buffer and len(batch) < _STATS_BATCH_SIZE:
                batch.append(_stats_buffer.popleft())

            try:
                await _batch_write_stats(batch)
            except Exception as e:
                logger.error(f"Stats consumer batch write error: {e}")
    except asyncio.CancelledError:
        while _stats_buffer:
            batch = []
            while _stats_buffer and len(batch) < _STATS_BATCH_SIZE:
                batch.append(_stats_buffer.popleft())
            try:
                await _batch_write_stats(batch)
            except Exception:
                pass
    finally:
        _stats_consumer_started = False
        _stats_flush_event = None


def _clean_db_str(value: Any) -> Any:
    if isinstance(value, str) and "\x00" in value:
        return value.replace("\x00", "")
    return value


def _split_stat_and_payload_row(current_info: dict) -> tuple[dict, Optional[dict]]:
    """将单条请求上下文拆分为主表轻量统计行与 request_payloads 冷数据行。"""
    stat_row: dict[str, Any] = {}
    for col in _REQUEST_STAT_WRITE_COLUMNS:
        if col in current_info:
            stat_row[col] = _clean_db_str(current_info[col])

    request_id = stat_row.get("request_id") or current_info.get("request_id")
    payload_row: Optional[dict[str, Any]] = None
    if request_id:
        has_payload = False
        candidate: dict[str, Any] = {
            "request_id": _clean_db_str(str(request_id)),
            "raw_data_expires_at": current_info.get("raw_data_expires_at"),
        }
        for col in _RAW_PAYLOAD_CONTENT_FIELDS:
            val = _clean_db_str(current_info.get(col))
            candidate[col] = val
            if val is not None:
                has_payload = True
        if has_payload:
            payload_row = candidate

    return stat_row, payload_row


async def _batch_write_stats(batch: list) -> None:
    """批量写入 request_stats（轻量主表）与 request_payloads（原文冷表），单事务参数化批量 INSERT。"""
    if not batch:
        return

    for attempt in range(SQLITE_MAX_RETRIES):
        try:
            if (DB_TYPE or "sqlite").lower() == "d1":
                from db import d1_client
                if d1_client is None:
                    return
                async with db_semaphore:
                    for current_info, _app in batch:
                        stat_row, payload_row = _split_stat_and_payload_row(current_info)
                        for key, value in list(stat_row.items()):
                            if isinstance(value, bool):
                                stat_row[key] = 1 if value else 0
                            elif isinstance(value, datetime):
                                stat_row[key] = format_d1_datetime(value)

                        insert_cols = [k for k in stat_row.keys() if k != "id"]
                        if insert_cols:
                            placeholders = ", ".join(["?" for _ in insert_cols])
                            sql = (
                                f"INSERT INTO request_stats ({', '.join(insert_cols)}) "
                                f"VALUES ({placeholders})"
                            )
                            params = [stat_row[k] for k in insert_cols]
                            await d1_client.execute(sql, params)

                        if payload_row:
                            for key, value in list(payload_row.items()):
                                if isinstance(value, datetime):
                                    payload_row[key] = format_d1_datetime(value)
                            p_cols = list(payload_row.keys())
                            p_placeholders = ", ".join(["?" for _ in p_cols])
                            p_sql = (
                                f"INSERT OR REPLACE INTO request_payloads ({', '.join(p_cols)}) "
                                f"VALUES ({p_placeholders})"
                            )
                            p_params = [payload_row[k] for k in p_cols]
                            await d1_client.execute(p_sql, p_params)

                await _update_paid_chain_states_batch(batch)
                return

            stat_rows: list[dict[str, Any]] = []
            payload_rows: list[dict[str, Any]] = []
            for current_info, _app in batch:
                stat_row, payload_row = _split_stat_and_payload_row(current_info)
                stat_rows.append(stat_row)
                if payload_row is not None:
                    payload_rows.append(payload_row)

            async with db_semaphore:
                async with async_session_scope() as session:
                    async with session.begin():
                        if stat_rows:
                            await session.execute(insert(RequestStat), stat_rows)
                        if payload_rows:
                            await session.execute(insert(RequestPayload), payload_rows)

            await _update_paid_chain_states_batch(batch)
            return

        except Exception as e:
            error_str = str(e).lower()
            is_lock_error = 'database is locked' in error_str or 'busy' in error_str

            if is_lock_error and attempt < SQLITE_MAX_RETRIES - 1:
                delay = SQLITE_RETRY_DELAY * (2 ** attempt)
                logger.warning(
                    f"Database locked (batch stats), retrying in {delay}s (attempt {attempt + 1}/{SQLITE_MAX_RETRIES})"
                )
                await asyncio.sleep(delay)
            else:
                logger.error(f"Error batch updating stats: {str(e)}")
                if is_debug:
                    import traceback
                    traceback.print_exc()
                break


async def update_channel_stats(request_id, provider, model, api_key, success, provider_api_key: str = None):
    """更新渠道统计到数据库"""
    if DISABLE_DATABASE:
        return

    for attempt in range(SQLITE_MAX_RETRIES):
        try:
            if (DB_TYPE or "sqlite").lower() == "d1":
                from db import d1_client
                if d1_client is None:
                    return
                async with db_semaphore:
                    sql = (
                        "INSERT INTO channel_stats "
                        "(request_id, provider, model, api_key, provider_api_key, success, timestamp) "
                        "VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)"
                    )
                    params = [
                        request_id,
                        provider,
                        model,
                        api_key,
                        provider_api_key,
                        1 if success else 0,
                    ]
                    await d1_client.execute(sql, params)
                return

            async with db_semaphore:
                async with async_session_scope() as session:
                    async with session.begin():
                        channel_stat = ChannelStat(
                            request_id=request_id,
                            provider=provider,
                            model=model,
                            api_key=api_key,
                            provider_api_key=provider_api_key,
                            success=success,
                        )
                        session.add(channel_stat)
                        await session.commit()
            return

        except Exception as e:
            error_str = str(e).lower()
            is_lock_error = 'database is locked' in error_str or 'busy' in error_str

            if is_lock_error and attempt < SQLITE_MAX_RETRIES - 1:
                delay = SQLITE_RETRY_DELAY * (2 ** attempt)
                logger.warning(
                    f"Database locked (channel stats), retrying in {delay}s (attempt {attempt + 1}/{SQLITE_MAX_RETRIES})"
                )
                await asyncio.sleep(delay)
            else:
                logger.error(f"Error updating channel stats: {str(e)}")
                if is_debug:
                    import traceback
                    traceback.print_exc()
                break


async def batch_update_channel_stats(items: list) -> None:
    """批量写入 channel stats，一个事务多条 INSERT。"""
    if DISABLE_DATABASE or not items:
        return

    for attempt in range(SQLITE_MAX_RETRIES):
        try:
            if (DB_TYPE or "sqlite").lower() == "d1":
                from db import d1_client
                if d1_client is None:
                    return

                placeholders = ", ".join(
                    ["(?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)" for _ in items]
                )
                sql = (
                    "INSERT INTO channel_stats "
                    "(request_id, provider, model, api_key, provider_api_key, success, timestamp) "
                    f"VALUES {placeholders}"
                )
                params = []
                for item in items:
                    params.extend([
                        item["request_id"],
                        item["provider"],
                        item["model"],
                        item["api_key"],
                        item.get("provider_api_key"),
                        1 if item["success"] else 0,
                    ])

                fallback_to_single = False
                async with db_semaphore:
                    try:
                        await d1_client.execute(sql, params)
                    except Exception as batch_exc:
                        error_str = str(batch_exc).lower()
                        is_lock_error = 'database is locked' in error_str or 'busy' in error_str
                        if is_lock_error:
                            raise
                        logger.warning(
                            f"D1 batch channel stats insert failed, falling back to single inserts: {batch_exc}"
                        )
                        fallback_to_single = True

                if fallback_to_single:
                    for item in items:
                        await update_channel_stats(
                            item["request_id"],
                            item["provider"],
                            item["model"],
                            item["api_key"],
                            item["success"],
                            provider_api_key=item.get("provider_api_key"),
                        )
                return

            async with db_semaphore:
                async with async_session_scope() as session:
                    async with session.begin():
                        channel_rows = [
                            {
                                "request_id": item["request_id"],
                                "provider": item["provider"],
                                "model": item["model"],
                                "api_key": item["api_key"],
                                "provider_api_key": item.get("provider_api_key"),
                                "success": bool(item["success"]),
                            }
                            for item in items
                        ]
                        await session.execute(insert(ChannelStat), channel_rows)
            return

        except Exception as e:
            error_str = str(e).lower()
            is_lock_error = 'database is locked' in error_str or 'busy' in error_str

            if is_lock_error and attempt < SQLITE_MAX_RETRIES - 1:
                delay = SQLITE_RETRY_DELAY * (2 ** attempt)
                logger.warning(
                    f"Database locked (batch channel stats), retrying in {delay}s (attempt {attempt + 1}/{SQLITE_MAX_RETRIES})"
                )
                await asyncio.sleep(delay)
            else:
                logger.error(f"Error batch updating channel stats: {str(e)}")
                if is_debug:
                    import traceback
                    traceback.print_exc()
                break


async def _update_paid_chain_states_batch(batch: list) -> None:
    """对同一批次内涉及到的付费 API Key 去重后统一刷新一次，避免同一批次重复查库。"""
    seen_targets: list[tuple[Any, str]] = []
    seen_keys: set[tuple[int, str]] = set()
    id_map_by_app: dict[int, dict[Any, str]] = {}

    for current_info, app in batch:
        if not app or not current_info.get('total_tokens', 0):
            continue
        states = getattr(app.state, 'paid_api_keys_states', {})
        if not states:
            continue
        if current_info.get('api_key_id') is not None:
            ancestor_ids = current_info.get('key_ancestor_ids') or []
            if isinstance(ancestor_ids, str):
                try:
                    ancestor_ids = json.loads(ancestor_ids)
                except Exception:
                    ancestor_ids = []
            ids = {current_info['api_key_id'], *ancestor_ids}
            app_ident = id(app)
            id_map = id_map_by_app.get(app_ident)
            if id_map is None:
                id_map = {
                    key['id']: key['api']
                    for key in app.state.config.get('api_keys', [])
                    if isinstance(key, dict) and key.get('id') is not None and 'api' in key
                }
                id_map_by_app[app_ident] = id_map
            keys = [id_map[kid] for kid in ids if kid in id_map]
        else:
            keys = [current_info.get('api_key'), *(current_info.get('key_ancestor_keys') or [])]
        for key in dict.fromkeys(keys):
            if key and key in states:
                ident = (id(app), key)
                if ident not in seen_keys:
                    seen_keys.add(ident)
                    seen_targets.append((app, key))

    for app, key in seen_targets:
        await update_paid_api_keys_states(app, key)
