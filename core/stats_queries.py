"""
数据库统计查询、历史费用累计与付费 API Key 状态同步模块。

所有对 DISABLE_DATABASE / DB_TYPE / async_session_scope 的运行时访问均经由 core.stats 门面读取，
保证测试对 core.stats 属性的 monkeypatch 在拆分后完全生效。
"""

from datetime import datetime, timedelta, timezone
import json
import sys
from typing import Any, Dict, List, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth import resolve_api_key_index
from core.d1_client import format_d1_datetime
from db import RequestStat


def _stats_facade():
    return sys.modules["core.stats"]


def key_history_patterns(key_id: str) -> list[str]:
    """Match one complete element of the compact JSON array, not an ID substring."""
    encoded = json.dumps(key_id).replace('!', '!!').replace('%', '!%').replace('_', '!_')
    return ['%' + left + encoded + right + '%' for left in ('[', ',') for right in (',', ']')]


def key_history_filter(key_id: str, api_key: str, branch: bool = False):
    direct = or_(RequestStat.api_key_id == key_id,
                 RequestStat.api_key_id.is_(None) & (RequestStat.api_key == api_key))
    return or_(direct, *(RequestStat.key_ancestor_ids.like(pattern, escape='!')
                        for pattern in key_history_patterns(key_id))) if branch else direct


def key_history_sql(key_id: str, api_key: str, branch: bool = False):
    direct = '(api_key_id = ? OR (api_key_id IS NULL AND api_key = ?))'
    params = [key_id, api_key]
    if branch:
        patterns = key_history_patterns(key_id)
        return '(' + direct + ' OR ' + ' OR '.join("key_ancestor_ids LIKE ? ESCAPE '!'" for _ in patterns) + ')', params + patterns
    return direct, params


async def compute_total_cost_from_db(
    filter_api_key: Optional[str] = None,
    start_dt_obj: Optional[datetime] = None,
    branch_key_id: Optional[str] = None,
) -> float:
    """
    直接从数据库历史记录累计成本：
    sum((prompt_tokens*prompt_price + completion_tokens*completion_price)/1e6)
    """
    facade = _stats_facade()
    if facade.DISABLE_DATABASE:
        return 0.0

    if (facade.DB_TYPE or "sqlite").lower() == "d1":
        from db import d1_client
        if d1_client is None:
            return 0.0

        sql = (
            "SELECT COALESCE(SUM((COALESCE(prompt_tokens, 0) * COALESCE(prompt_price, 0.0) "
            "+ COALESCE(completion_tokens, 0) * COALESCE(completion_price, 0.0)) / 1000000.0), 0.0) AS total_cost "
            "FROM request_stats WHERE 1=1"
        )
        params: list[Any] = []
        if branch_key_id is not None:
            clause, key_params = key_history_sql(branch_key_id, filter_api_key, branch=True)
            sql += ' AND ' + clause
            params.extend(key_params)
        elif filter_api_key:
            sql += " AND api_key = ?"
            params.append(filter_api_key)
        if start_dt_obj:
            sql += " AND timestamp >= ?"
            params.append(format_d1_datetime(start_dt_obj))
        total_cost = await d1_client.query_value(sql, params, column="total_cost", default=0.0)
        try:
            return float(total_cost or 0.0)
        except Exception:
            return 0.0

    async with facade.async_session_scope() as session:
        expr = (
            func.coalesce(RequestStat.prompt_tokens, 0) * func.coalesce(RequestStat.prompt_price, 0.0)
            + func.coalesce(RequestStat.completion_tokens, 0) * func.coalesce(RequestStat.completion_price, 0.0)
        ) / 1000000.0
        query = select(func.coalesce(func.sum(expr), 0.0))
        if branch_key_id is not None:
            query = query.where(key_history_filter(branch_key_id, filter_api_key, branch=True))
        elif filter_api_key:
            query = query.where(RequestStat.api_key == filter_api_key)
        if start_dt_obj:
            query = query.where(RequestStat.timestamp >= start_dt_obj)
        result = await session.execute(query)
        total_cost = result.scalar_one() or 0.0
        try:
            total_cost = float(total_cost)
        except Exception:
            total_cost = 0.0
        return total_cost


async def _query_token_usage_d1(
    filter_api_key: Optional[str] = None,
    filter_model: Optional[str] = None,
    start_dt: Optional[datetime] = None,
    end_dt: Optional[datetime] = None,
) -> List[Dict]:
    from db import d1_client
    if d1_client is None:
        return []

    sql = (
        "SELECT api_key, model, "
        "COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens, "
        "COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens, "
        "COALESCE(SUM(total_tokens), 0) AS total_tokens, "
        "COUNT(id) AS request_count "
        "FROM request_stats WHERE 1=1"
    )
    params: list[Any] = []
    if filter_api_key:
        sql += " AND api_key = ?"
        params.append(filter_api_key)
    if filter_model:
        sql += " AND model = ?"
        params.append(filter_model)
    if start_dt:
        sql += " AND timestamp >= ?"
        params.append(format_d1_datetime(start_dt))
    if end_dt:
        sql += " AND timestamp < ?"
        params.append(format_d1_datetime(end_dt + timedelta(days=1)))
    if not filter_model:
        sql += " AND model IS NOT NULL AND model != ''"
    sql += " GROUP BY api_key, model"

    rows = await d1_client.query_all(sql, params)
    processed_usage = []
    for row in rows:
        api_key = row.get("api_key", "")
        if api_key and len(api_key) > 7:
            api_key_prefix = f"{api_key[:7]}...{api_key[-4:]}"
        else:
            api_key_prefix = api_key
        processed_usage.append(
            {
                "api_key_prefix": api_key_prefix,
                "model": row.get("model"),
                "total_prompt_tokens": int(row.get("total_prompt_tokens") or 0),
                "total_completion_tokens": int(row.get("total_completion_tokens") or 0),
                "total_tokens": int(row.get("total_tokens") or 0),
                "request_count": int(row.get("request_count") or 0),
            }
        )
    return processed_usage


async def query_token_usage(
    session: AsyncSession,
    filter_api_key: Optional[str] = None,
    filter_model: Optional[str] = None,
    start_dt: Optional[datetime] = None,
    end_dt: Optional[datetime] = None,
) -> List[Dict]:
    """Queries the RequestStat table for aggregated token usage."""
    query = select(
        RequestStat.api_key,
        RequestStat.model,
        func.sum(RequestStat.prompt_tokens).label("total_prompt_tokens"),
        func.sum(RequestStat.completion_tokens).label("total_completion_tokens"),
        func.sum(RequestStat.total_tokens).label("total_tokens"),
        func.count(RequestStat.id).label("request_count"),
    ).group_by(RequestStat.api_key, RequestStat.model)

    if filter_api_key:
        query = query.where(RequestStat.api_key == filter_api_key)
    if filter_model:
        query = query.where(RequestStat.model == filter_model)
    if start_dt:
        query = query.where(RequestStat.timestamp >= start_dt)
    if end_dt:
        query = query.where(RequestStat.timestamp < end_dt + timedelta(days=1))

    if not filter_model:
        query = query.where(RequestStat.model.isnot(None) & (RequestStat.model != ''))

    result = await session.execute(query)
    rows = result.mappings().all()

    processed_usage = []
    for row in rows:
        usage_dict = dict(row)
        api_key = usage_dict.get("api_key", "")
        if api_key and len(api_key) > 7:
            usage_dict["api_key_prefix"] = f"{api_key[:7]}...{api_key[-4:]}"
        else:
            usage_dict["api_key_prefix"] = api_key
        del usage_dict["api_key"]
        processed_usage.append(usage_dict)

    return processed_usage


async def get_usage_data(
    filter_api_key: Optional[str] = None,
    filter_model: Optional[str] = None,
    start_dt_obj: Optional[datetime] = None,
    end_dt_obj: Optional[datetime] = None,
) -> List[Dict]:
    """查询数据库并获取令牌使用数据。"""
    facade = _stats_facade()
    if (facade.DB_TYPE or "sqlite").lower() == "d1":
        return await facade._query_token_usage_d1(
            filter_api_key=filter_api_key,
            filter_model=filter_model,
            start_dt=start_dt_obj,
            end_dt=end_dt_obj,
        )
    async with facade.async_session_scope() as session:
        return await facade.query_token_usage(
            session=session,
            filter_api_key=filter_api_key,
            filter_model=filter_model,
            start_dt=start_dt_obj,
            end_dt=end_dt_obj,
        )


async def update_paid_api_keys_states(app, paid_key: str):
    """更新付费 API 密钥的状态，返回 (credits, total_cost) 元组。"""
    from utils import safe_get
    facade = _stats_facade()

    check_index = resolve_api_key_index(app, paid_key)
    if check_index is None:
        check_index = app.state.api_list.index(paid_key)
    credits = safe_get(app.state.config, 'api_keys', check_index, "preferences", "credits", default=-1)
    created_at = safe_get(
        app.state.config,
        'api_keys',
        check_index,
        "preferences",
        "created_at",
        default=datetime.now(timezone.utc) - timedelta(days=30),
    )
    created_at = created_at.astimezone(timezone.utc)

    if credits != -1:
        all_tokens_info = await facade.get_usage_data(filter_api_key=paid_key, start_dt_obj=created_at)
        total_cost = await facade.compute_total_cost_from_db(
            filter_api_key=paid_key,
            start_dt_obj=created_at,
            branch_key_id=app.state.config['api_keys'][check_index].get('id'),
        )

        app.state.paid_api_keys_states[paid_key] = {
            "credits": credits,
            "created_at": created_at,
            "all_tokens_info": all_tokens_info,
            "total_cost": total_cost,
            "enabled": True if total_cost <= credits else False,
        }
        return credits, total_cost

    return credits, 0
