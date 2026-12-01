"""
后台数据库维护任务模块（SQLite 自动压缩、过期原文清理与过期日志自动轮转清理）。

从 main.py 抽离以收敛入口文件复杂度，并由 main.py 重新导出保持外部与测试兼容。
"""

import asyncio
from datetime import datetime, timedelta, timezone
import os
import sqlite3
import sys
from typing import Optional

from core.log_config import logger
from db import DB_TYPE, DISABLE_DATABASE, RequestPayload, RequestStat, async_session_scope
from utils import safe_get

# ---- 数据库压缩闸门 ----
db_ready = asyncio.Event()
db_ready.set()  # 初始状态：放行
_db_ready = db_ready
_last_compact_date = None  # 每天最多压缩一次


def _resolve_db_ready_gate() -> asyncio.Event:
    main_mod = sys.modules.get("main")
    gate = getattr(main_mod, "_db_ready", None) if main_mod is not None else None
    return gate if isinstance(gate, asyncio.Event) else _db_ready


async def _do_compact_db(app):
    """执行 VACUUM INTO 压缩数据库（纯执行，不含条件判断）。"""
    global _last_compact_date
    from db import close_db, get_sqlite_db_path, init_db

    db_path = get_sqlite_db_path()
    if not db_path or not os.path.exists(db_path):
        return
    compact_path = db_path + '.compact'
    old_path = db_path + '.old'
    db_size_mb = os.path.getsize(db_path) / (1024 * 1024)

    gate = _resolve_db_ready_gate()
    gate.clear()
    logger.info('[db_compact] 已挂起新请求')

    try:
        from core.stats import _stats_buffer, db_semaphore
        for _ in range(100):  # 最多等 10 秒
            if len(_stats_buffer) == 0:
                break
            await asyncio.sleep(0.1)

        async with db_semaphore:
            def do_vacuum_into():
                if os.path.exists(compact_path):
                    os.remove(compact_path)
                conn = sqlite3.connect(db_path)
                conn.execute("VACUUM INTO ?", (compact_path,))
                conn.close()

            await asyncio.to_thread(do_vacuum_into)
            compact_size_mb = os.path.getsize(compact_path) / (1024 * 1024)
            logger.info(f'[db_compact] VACUUM INTO 完成: {db_size_mb:.0f}MB -> {compact_size_mb:.0f}MB')

            await close_db()

            def do_replace():
                for suffix in ['', '-wal', '-shm']:
                    src = db_path + suffix
                    dst = old_path + suffix
                    if os.path.exists(src):
                        os.rename(src, dst)
                os.rename(compact_path, db_path)

            await asyncio.to_thread(do_replace)
            await init_db()

            def do_cleanup_old():
                for suffix in ['', '-wal', '-shm']:
                    f = old_path + suffix
                    if os.path.exists(f):
                        try:
                            os.remove(f)
                        except OSError:
                            pass

            await asyncio.to_thread(do_cleanup_old)

        _last_compact_date = datetime.now().date()
        logger.info(f'[db_compact] 压缩完成，节省 {db_size_mb - compact_size_mb:.0f}MB')

    except Exception as e:
        logger.error(f'[db_compact] 压缩失败: {e}')
        try:
            if os.path.exists(old_path):
                if os.path.exists(db_path):
                    os.remove(db_path)
                os.rename(old_path, db_path)
                for suffix in ['-wal', '-shm']:
                    if os.path.exists(old_path + suffix):
                        if os.path.exists(db_path + suffix):
                            os.remove(db_path + suffix)
                        os.rename(old_path + suffix, db_path + suffix)
                logger.info('[db_compact] 已恢复旧数据库')
            if os.path.exists(compact_path):
                os.remove(compact_path)
            await init_db()
        except Exception as re_err:
            logger.error(f'[db_compact] 恢复也失败了: {re_err}')
    finally:
        gate.set()
        logger.info('[db_compact] 已恢复接受请求')


async def db_compact_loop(app):
    """独立的数据库自动压缩定时任务。每 10 分钟检查一次。"""
    global _last_compact_date
    defer_count = 0
    MAX_DEFER = 3

    await asyncio.sleep(120)

    while True:
        try:
            await asyncio.sleep(600)

            if DISABLE_DATABASE or (DB_TYPE or "sqlite").lower() != "sqlite":
                continue

            prefs = {}
            if hasattr(app, 'state') and hasattr(app.state, 'config'):
                prefs = (app.state.config or {}).get('preferences', {})

            tz_name = str(prefs.get('log_retention_timezone') or '').strip()
            if tz_name:
                try:
                    from zoneinfo import ZoneInfo
                    tz = ZoneInfo(tz_name)
                except Exception:
                    tz = datetime.now().astimezone().tzinfo
            else:
                tz = datetime.now().astimezone().tzinfo

            now_local = datetime.now(tz)
            today = now_local.date()

            if _last_compact_date == today:
                defer_count = 0
                continue

            compact_start = int(prefs.get('db_compact_hour_start', 3))
            compact_end = int(prefs.get('db_compact_hour_end', 5))
            compact_threshold_mb = int(prefs.get('db_compact_threshold_mb', 1024))

            current_hour = now_local.hour
            if compact_start <= compact_end:
                in_window = compact_start <= current_hour < compact_end
            else:
                in_window = current_hour >= compact_start or current_hour < compact_end

            if not in_window:
                defer_count = 0
                continue

            from db import get_sqlite_db_path
            db_path = get_sqlite_db_path()
            if not db_path or not os.path.exists(db_path):
                continue
            db_size_mb = os.path.getsize(db_path) / (1024 * 1024)
            if db_size_mb <= compact_threshold_mb:
                continue

            busy = False
            buffer_len = 0
            try:
                from core.stats import _stats_buffer
                buffer_len = len(_stats_buffer)
                if buffer_len > 10:
                    busy = True
            except ImportError:
                pass

            if busy and defer_count < MAX_DEFER:
                defer_count += 1
                logger.info(f'[db_compact] 请求活跃 (buffer={buffer_len}), 推迟压缩 ({defer_count}/{MAX_DEFER})')
                continue

            if defer_count >= MAX_DEFER:
                logger.info(f'[db_compact] 已推迟 {MAX_DEFER} 次，强制执行')

            logger.info(
                f'[db_compact] 触发压缩: {db_size_mb:.0f}MB > {compact_threshold_mb}MB, '
                f'时间 {now_local.strftime("%H:%M")} (窗口 {compact_start}:00-{compact_end}:00)'
            )

            await _do_compact_db(app)
            defer_count = 0

        except asyncio.CancelledError:
            logger.info('[db_compact] Task cancelled')
            break
        except Exception as e:
            logger.error(f'[db_compact] Loop error: {e}')
            await asyncio.sleep(60)


async def cleanup_expired_raw_data():
    """定时清理过期的原始数据（请求头、请求体、返回体），每小时执行一次。"""
    from sqlalchemy import delete, update

    first_run = True
    while True:
        try:
            if not first_run:
                await asyncio.sleep(3600)
            first_run = False

            if DISABLE_DATABASE:
                await asyncio.sleep(3600)
                continue

            async with async_session_scope() as db:
                now = datetime.now(timezone.utc)

                if (DB_TYPE or "sqlite").lower() == "d1":
                    p_res = await db.execute(
                        "DELETE FROM request_payloads "
                        "WHERE raw_data_expires_at IS NOT NULL AND raw_data_expires_at < ?",
                        [now],
                    )
                    p_count = int((p_res.get("meta") or {}).get("changes") or 0)
                    result = await db.execute(
                        "UPDATE request_stats "
                        "SET request_headers = NULL, request_body = NULL, upstream_request_headers = NULL, upstream_request_body = NULL, upstream_response_headers = NULL, upstream_response_body = NULL, response_body = NULL, retry_path = NULL "
                        "WHERE raw_data_expires_at IS NOT NULL "
                        "AND raw_data_expires_at < ? "
                        "AND (request_headers IS NOT NULL OR request_body IS NOT NULL OR upstream_request_headers IS NOT NULL OR upstream_request_body IS NOT NULL OR upstream_response_headers IS NOT NULL OR upstream_response_body IS NOT NULL OR response_body IS NOT NULL OR retry_path IS NOT NULL)",
                        [now],
                    )
                    rowcount = int((result.get("meta") or {}).get("changes") or 0) + p_count
                    if rowcount > 0:
                        logger.info(f"Cleaned up expired raw data from {rowcount} log entries")
                    continue

                p_del_stmt = (
                    delete(RequestPayload)
                    .where(RequestPayload.raw_data_expires_at.isnot(None))
                    .where(RequestPayload.raw_data_expires_at < now)
                )
                p_res = await db.execute(p_del_stmt)

                stmt = (
                    update(RequestStat)
                    .where(RequestStat.raw_data_expires_at.isnot(None))
                    .where(RequestStat.raw_data_expires_at < now)
                    .where(
                        (RequestStat.request_headers.isnot(None))
                        | (RequestStat.request_body.isnot(None))
                        | (RequestStat.upstream_request_headers.isnot(None))
                        | (RequestStat.upstream_request_body.isnot(None))
                        | (RequestStat.upstream_response_headers.isnot(None))
                        | (RequestStat.upstream_response_body.isnot(None))
                        | (RequestStat.response_body.isnot(None))
                        | (RequestStat.retry_path.isnot(None))
                    )
                    .values(
                        request_headers=None,
                        request_body=None,
                        upstream_request_headers=None,
                        upstream_request_body=None,
                        upstream_response_headers=None,
                        upstream_response_body=None,
                        response_body=None,
                        retry_path=None,
                    )
                )
                result = await db.execute(stmt)
                await db.commit()

                cleaned_total = int(p_res.rowcount or 0) + int(result.rowcount or 0)
                if cleaned_total > 0:
                    logger.info(f"Cleaned up expired raw data from {cleaned_total} log entries")
                    if (DB_TYPE or "sqlite").lower() == "sqlite":
                        try:
                            import aiosqlite
                            from db import get_sqlite_db_path
                            db_path = get_sqlite_db_path() or "data/stats.db"
                            async with aiosqlite.connect(db_path) as vacuum_conn:
                                async with vacuum_conn.execute("PRAGMA incremental_vacuum(50000)") as cur:
                                    await cur.fetchall()
                                async with vacuum_conn.execute("PRAGMA wal_checkpoint(PASSIVE)") as cur:
                                    await cur.fetchall()
                                logger.info("SQLite incremental_vacuum completed after raw data cleanup")
                        except Exception as ve:
                            logger.warning(f"SQLite incremental_vacuum failed (non-critical): {ve}")

        except asyncio.CancelledError:
            logger.info("Raw data cleanup task cancelled")
            break
        except Exception as e:
            logger.error(f"Error in raw data cleanup task: {e}")
            await asyncio.sleep(60)


async def cleanup_expired_logs(app):
    """按全局配置清理过期日志行（删除整行，不保留）。"""
    from sqlalchemy import delete
    from db import ChannelStat

    def _parse_run_at(value: Optional[str]) -> tuple[int, int]:
        text = str(value or "").strip()
        if not text:
            return 3, 0
        parts = text.split(":")
        try:
            if len(parts) == 1:
                h, m = int(parts[0]), 0
            else:
                h, m = int(parts[0]), int(parts[1])
            return max(0, min(23, h)), max(0, min(59, m))
        except Exception:
            return 3, 0

    def _get_tz(prefs: dict) -> timezone:
        tz_name = str(prefs.get("log_retention_timezone") or "").strip()
        if tz_name:
            try:
                from zoneinfo import ZoneInfo
                return ZoneInfo(tz_name)  # type: ignore
            except Exception:
                pass
        try:
            local_tz = datetime.now().astimezone().tzinfo
            if local_tz is not None:
                return local_tz  # type: ignore
        except Exception:
            pass
        return timezone.utc

    def _seconds_until_next_run(now: datetime, hour: int, minute: int) -> int:
        target = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if target <= now:
            target = target + timedelta(days=1)
        return max(1, int((target - now).total_seconds()))

    next_sleep_seconds = 0
    while True:
        try:
            if next_sleep_seconds:
                await asyncio.sleep(next_sleep_seconds)
                next_sleep_seconds = 0

            if DISABLE_DATABASE:
                next_sleep_seconds = 3600
                continue

            if not app or not hasattr(app, "state") or not getattr(app.state, "config", None):
                next_sleep_seconds = 5
                continue

            prefs = safe_get(app.state.config, "preferences", default={}) or {}
            mode = str(prefs.get("log_retention_mode") or "").strip().lower()
            days = prefs.get("log_retention_days")

            tz = _get_tz(prefs)
            run_hour, run_minute = _parse_run_at(prefs.get("log_retention_run_at"))
            now_local = datetime.now(tz)

            target_today = now_local.replace(hour=run_hour, minute=run_minute, second=0, microsecond=0)
            grace_seconds = 10 * 60

            if mode != "auto_delete":
                next_sleep_seconds = _seconds_until_next_run(now_local, run_hour, run_minute)
                continue

            delta_seconds = (now_local - target_today).total_seconds()
            if delta_seconds < 0 or delta_seconds > grace_seconds:
                next_sleep_seconds = _seconds_until_next_run(now_local, run_hour, run_minute)
                continue

            try:
                retention_days = int(days) if days is not None else 30
            except Exception:
                retention_days = 30

            if retention_days <= 0:
                next_sleep_seconds = _seconds_until_next_run(now_local, run_hour, run_minute)
                continue

            now_utc = datetime.now(timezone.utc)
            cutoff = now_utc - timedelta(days=retention_days)

            if (DB_TYPE or "sqlite").lower() == "d1":
                try:
                    from db import d1_client
                except Exception:
                    next_sleep_seconds = 60
                    continue
                if d1_client is None:
                    next_sleep_seconds = 60
                    continue

                await d1_client.execute("DELETE FROM request_payloads WHERE created_at < ?", [cutoff])
                res1 = await d1_client.execute("DELETE FROM request_stats WHERE timestamp < ?", [cutoff])
                changes1 = int((res1.get("meta") or {}).get("changes") or 0)
                res2 = await d1_client.execute("DELETE FROM channel_stats WHERE timestamp < ?", [cutoff])
                changes2 = int((res2.get("meta") or {}).get("changes") or 0)

                if changes1 or changes2:
                    logger.info(
                        f"Auto-deleted expired logs (retention_days={retention_days}): "
                        f"request_stats={changes1}, channel_stats={changes2}"
                    )
                next_sleep_seconds = _seconds_until_next_run(now_local, run_hour, run_minute)
                continue

            async with async_session_scope() as session:
                await session.execute(delete(RequestPayload).where(RequestPayload.created_at < cutoff))
                r1 = await session.execute(delete(RequestStat).where(RequestStat.timestamp < cutoff))
                r2 = await session.execute(delete(ChannelStat).where(ChannelStat.timestamp < cutoff))
                await session.commit()

                affected1 = int(r1.rowcount or 0) if hasattr(r1, "rowcount") else 0
                affected2 = int(r2.rowcount or 0) if hasattr(r2, "rowcount") else 0
                if affected1 or affected2:
                    logger.info(
                        f"Auto-deleted expired logs (retention_days={retention_days}): "
                        f"request_stats={affected1}, channel_stats={affected2}"
                    )

            next_sleep_seconds = _seconds_until_next_run(datetime.now(tz), run_hour, run_minute)

        except asyncio.CancelledError:
            logger.info("Logs retention cleanup task cancelled")
            break
        except Exception as e:
            logger.error(f"Error in logs retention cleanup task: {e}")
            next_sleep_seconds = 60
