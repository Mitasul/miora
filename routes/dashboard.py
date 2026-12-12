"""
全景遥测仪表盘路由（/v1/stats/dashboard_overview）。

SQL 模板、价格估算与内存多维聚合已拆入 routes.dashboard_helpers，
本模块聚焦时间窗口解析、多数据库查询执行与路由层缓存控制，并重导出辅助函数保持兼容。
"""

from datetime import datetime, timedelta, timezone
import time as time_module
from typing import Any, Mapping, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import case, desc, func, select

from core.d1_client import format_d1_datetime, parse_d1_datetime
from core.log_config import logger
from db import ChannelStat, DB_TYPE, DISABLE_DATABASE, RequestStat, async_session_scope
from routes.dashboard_helpers import (
    _add_stat_acc,
    _dashboard_sqlite_queries,
    _fallback_estimate_model_price,
    _finalize_stat_metrics,
    _key_analytics_hash,
    _key_analytics_prefix,
    _new_stat_acc,
    _safe_float,
    _safe_int,
    _stringify_datetime,
    aggregate_dashboard_overview_payload,
    build_activity_heatmap_payload,
    make_key_identity_resolver,
)
from routes.deps import rate_limit_dependency, verify_admin_api_key
from routes.logs import _bool_from_db, parse_datetime_input

router = APIRouter()

_DASHBOARD_HEATMAP_CACHE: dict[tuple[Any, ...], tuple[float, dict[str, Any]]] = {}
_DASHBOARD_HEATMAP_TTL_SEC = 120.0


@router.get("/v1/stats/dashboard_overview", dependencies=[Depends(rate_limit_dependency)])
async def get_dashboard_overview(
    request: Request,
    token: str = Depends(verify_admin_api_key),
    range_key: str = Query(default="24h", description="Time range key: 1h | 6h | 24h | today | 3d | week | month | 30d | all"),
    start_datetime: Optional[str] = Query(default=None, description="Optional custom start ISO datetime"),
    end_datetime: Optional[str] = Query(default=None, description="Optional custom end ISO datetime"),
    model: Optional[str] = Query(default=None, description="Optional comma-separated model filter"),
    provider: Optional[str] = Query(default=None, description="Optional comma-separated provider filter"),
    key_hash: Optional[str] = Query(default=None, description="Optional comma-separated key_hash filter"),
    tz_offset_minutes: int = Query(default=-480, ge=-840, le=840, description="Browser timezoneOffset in minutes (e.g. -480 for UTC+8)"),
    recent_limit: int = Query(default=40, ge=10, le=200),
    include_heatmap: bool = True,
    heatmap_only: bool = False,
    force_refresh: bool = False,
):
    """仪表盘全景统计端点：单次请求返回全套遥测卡片、多模式时序、渠道成功率、接口分布、最近请求、热力图与多维明细。"""
    if DISABLE_DATABASE:
        return JSONResponse(content={"empty": True})
    db_type = (DB_TYPE or "sqlite").lower()

    app = request.app
    now_utc = datetime.now(timezone.utc)
    local_offset = timedelta(minutes=-tz_offset_minutes)
    local_tz = timezone(local_offset)
    now_local = now_utc.astimezone(local_tz)

    filter_models = {m.strip() for m in (model or "").split(",") if m.strip()}
    filter_providers_raw = {p.strip() for p in (provider or "").split(",") if p.strip()}
    filter_key_hashes = {k.strip().lower() for k in (key_hash or "").split(",") if k.strip()}

    cfg = app.state.config if (app is not None and hasattr(app.state, "config") and isinstance(app.state.config, dict)) else {}
    _resolve_key_identity = make_key_identity_resolver(cfg)

    def _provider_matches(prov_name: str) -> bool:
        if not filter_providers_raw:
            return True
        return prov_name in filter_providers_raw or any(prov_name.startswith(fp + ":") for fp in filter_providers_raw)

    def _key_matches(k_hash: str) -> bool:
        return not filter_key_hashes or k_hash in filter_key_hashes

    rk = (range_key or "24h").strip().lower()
    end_dt = now_utc
    hours_map = {"1h": 1, "6h": 6, "24h": 24, "3d": 72, "week": 168, "7d": 168, "30d": 720}
    if start_datetime or end_datetime:
        try:
            start_dt: Optional[datetime] = parse_datetime_input(start_datetime) if start_datetime else (now_utc - timedelta(hours=24))
            end_dt = parse_datetime_input(end_datetime) if end_datetime else now_utc
            if start_dt and end_dt < start_dt:
                start_dt, end_dt = end_dt, start_dt
            span_h = max(1.0, (end_dt - start_dt).total_seconds() / 3600.0) if start_dt else 24.0
            granularity = "hour" if span_h <= 96 else "day"
        except ValueError:
            start_dt = now_utc - timedelta(hours=24)
            granularity = "hour"
    elif rk in hours_map:
        h = hours_map[rk]
        start_dt = now_utc - timedelta(hours=h)
        granularity = "hour" if h <= 72 else "day"
    elif rk == "today":
        start_dt = now_local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
        granularity = "hour"
    elif rk == "month":
        start_dt = now_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
        granularity = "hour" if (now_utc - start_dt).total_seconds() <= 72 * 3600 else "day"
    elif rk == "all":
        start_dt = None
        granularity = "day"
    else:
        start_dt = now_utc - timedelta(hours=24)
        granularity = "hour"

    heatmap_start_local = (now_local - timedelta(days=364)).replace(hour=0, minute=0, second=0, microsecond=0)
    heatmap_start_dt = heatmap_start_local.astimezone(timezone.utc)
    sqlite_tz_mod = f"{int(local_offset.total_seconds() // 60):+d} minutes"

    price_memo: dict[tuple[str, str], tuple[float, float, float]] = {}

    def _row_cost_usd(prompt_tok: int, comp_tok: int, cached_tok: int, rec_cost: float, model_name: str, provider_name: str) -> float:
        if rec_cost and rec_cost > 0:
            return float(rec_cost)
        key = (model_name or "", provider_name or "")
        prices = price_memo.get(key)
        if prices is None:
            prices = _fallback_estimate_model_price(app, model_name, provider_name)
            price_memo[key] = prices
        p_in, p_out, p_cache = prices
        return (max(0, prompt_tok - cached_tok) * p_in + cached_tok * p_cache + comp_tok * p_out) / 1_000_000.0

    has_any_filter = bool(filter_models or filter_providers_raw or filter_key_hashes)
    fetch_recent_limit = min(800, recent_limit * 5 if has_any_filter else recent_limit)

    def _matches_row(r: Mapping[str, Any]) -> bool:
        if filter_models and str(r.get("model") or "unknown") not in filter_models:
            return False
        if not _provider_matches(str(r.get("provider") or "unknown")):
            return False
        if filter_key_hashes:
            k_ident = _resolve_key_identity(r.get("api_key"), r.get("api_key_name"), r.get("api_key_group"))
            if not _key_matches(k_ident["key_hash"]):
                return False
        return True

    bucket_fmt = "%Y-%m-%d %H:00" if granularity == "hour" else "%Y-%m-%d"
    sql_templates = _dashboard_sqlite_queries(has_any_filter)
    heatmap_rows: list[Mapping[str, Any]] = []
    channel_rows: list[Mapping[str, Any]] = []
    endpoint_rows: list[Mapping[str, Any]] = []

    hm_cache_key = (
        db_type,
        sqlite_tz_mod,
        heatmap_start_local.date().isoformat(),
        tuple(sorted(filter_models)),
        tuple(sorted(filter_providers_raw)),
        tuple(sorted(filter_key_hashes)),
    )
    now_mono = time_module.monotonic()
    effective_include_heatmap = include_heatmap or heatmap_only
    cached_hm_entry = _DASHBOARD_HEATMAP_CACHE.get(hm_cache_key) if (effective_include_heatmap and not force_refresh) else None
    cached_heatmap_payload: Optional[dict[str, Any]] = (
        cached_hm_entry[1]
        if (cached_hm_entry is not None and (now_mono - cached_hm_entry[0]) < _DASHBOARD_HEATMAP_TTL_SEC)
        else None
    )
    need_db_heatmap = bool(effective_include_heatmap and cached_heatmap_payload is None)

    if heatmap_only and cached_heatmap_payload is not None:
        return JSONResponse(content={"activity_heatmap": cached_heatmap_payload})

    ts_rows: list[Mapping[str, Any]] = []
    recent_rows: list[Mapping[str, Any]] = []

    if db_type == "d1":
        from db import d1_client
        if d1_client is None:
            raise HTTPException(status_code=503, detail="D1 client is not initialized.")
        if not heatmap_only:
            if start_dt is None:
                bounds_rows = await d1_client.query_all("SELECT MIN(timestamp) AS min_ts FROM request_stats")
                parsed_min = parse_d1_datetime(bounds_rows[0].get("min_ts")) if bounds_rows and bounds_rows[0].get("min_ts") else None
                if parsed_min:
                    start_dt = parsed_min
                    if (end_dt - start_dt).total_seconds() <= 96 * 3600:
                        granularity = "hour"
                        bucket_fmt = "%Y-%m-%d %H:00"
            if start_dt is None:
                start_dt = now_utc - timedelta(days=30)

            start_str = format_d1_datetime(start_dt)
            end_str = format_d1_datetime(end_dt)
        else:
            if start_dt is None:
                start_dt = now_utc - timedelta(days=30)
            start_str = ""
            end_str = ""
        heatmap_start_str = format_d1_datetime(heatmap_start_dt)

        fmt_q = {"p_bucket": "?", "p_tz": "?", "p_start": "?", "p_end": "?", "p_limit": "?", "p_hm_start": "?"}
        if not heatmap_only:
            ts_rows = await d1_client.query_all(sql_templates["ts"].format(**fmt_q), [bucket_fmt, sqlite_tz_mod, start_str, end_str])
            recent_rows_all = await d1_client.query_all(sql_templates["recent"].format(**fmt_q), [start_str, end_str, fetch_recent_limit])
            recent_rows = [r for r in recent_rows_all if _matches_row(r)][:recent_limit]
            channel_rows = await d1_client.query_all(
                "SELECT provider, COUNT(*) AS total, SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS success_count "
                "FROM channel_stats WHERE timestamp >= ? AND timestamp <= ? GROUP BY provider",
                [start_str, end_str],
            )
            endpoint_rows = await d1_client.query_all(
                "SELECT endpoint, COUNT(*) AS count FROM request_stats "
                "WHERE timestamp >= ? AND timestamp <= ? GROUP BY endpoint ORDER BY count DESC LIMIT 12",
                [start_str, end_str],
            )
        if need_db_heatmap:
            heatmap_rows = await d1_client.query_all(sql_templates["heatmap"].format(**fmt_q), [sqlite_tz_mod, heatmap_start_str])
    else:
        async with async_session_scope() as session:
            from sqlalchemy import text as sa_text

            if not heatmap_only and start_dt is None:
                bounds_row = (await session.execute(select(func.min(RequestStat.timestamp).label("min_ts")))).mappings().first()
                parsed_min = parse_d1_datetime(bounds_row.get("min_ts")) if bounds_row and bounds_row.get("min_ts") else None
                if parsed_min:
                    start_dt = parsed_min
                    if (end_dt - start_dt).total_seconds() <= 96 * 3600:
                        granularity = "hour"
                        bucket_fmt = "%Y-%m-%d %H:00"
            if start_dt is None:
                start_dt = now_utc - timedelta(days=30)

            start_str = start_dt.strftime("%Y-%m-%d %H:%M:%S")
            end_str = end_dt.strftime("%Y-%m-%d %H:%M:%S")
            heatmap_start_str = heatmap_start_dt.strftime("%Y-%m-%d %H:%M:%S")

            if db_type == "sqlite":
                fmt_named = {
                    "p_bucket": ":bucket_fmt",
                    "p_tz": ":tz_mod",
                    "p_start": ":start_str",
                    "p_end": ":end_str",
                    "p_limit": ":limit",
                    "p_hm_start": ":heatmap_start_str",
                }
                if not heatmap_only:
                    ts_rows = (await session.execute(sa_text(sql_templates["ts"].format(**fmt_named)), {
                        "bucket_fmt": bucket_fmt,
                        "tz_mod": sqlite_tz_mod,
                        "start_str": start_str,
                        "end_str": end_str,
                    })).mappings().all()
                    recent_rows_all = (await session.execute(sa_text(sql_templates["recent"].format(**fmt_named)), {
                        "start_str": start_str,
                        "end_str": end_str,
                        "limit": fetch_recent_limit,
                    })).mappings().all()
                    recent_rows = [r for r in recent_rows_all if _matches_row(r)][:recent_limit]
                    channel_rows = (await session.execute(sa_text(
                        "SELECT provider, COUNT(*) AS total, SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS success_count "
                        "FROM channel_stats WHERE timestamp >= :start_str AND timestamp <= :end_str GROUP BY provider"
                    ), {"start_str": start_str, "end_str": end_str})).mappings().all()
                    endpoint_rows = (await session.execute(sa_text(
                        "SELECT endpoint, COUNT(*) AS count FROM request_stats "
                        "WHERE timestamp >= :start_str AND timestamp <= :end_str GROUP BY endpoint ORDER BY count DESC LIMIT 12"
                    ), {"start_str": start_str, "end_str": end_str})).mappings().all()
                if need_db_heatmap:
                    heatmap_rows = (await session.execute(sa_text(sql_templates["heatmap"].format(**fmt_named)), {
                        "tz_mod": sqlite_tz_mod,
                        "heatmap_start_str": heatmap_start_str,
                    })).mappings().all()
            else:
                sql_pushdown_ok = False
                if db_type in ("postgres", "mysql"):
                    try:
                        async with session.begin_nested():
                            offset_min = int(local_offset.total_seconds() // 60)
                            offset_sec = int(local_offset.total_seconds())
                            if db_type == "postgres":
                                pg_fmt = "YYYY-MM-DD HH24:00" if granularity == "hour" else "YYYY-MM-DD"
                                bucket_expr = "to_char(to_timestamp(extract(epoch from timestamp) + :offset_sec) AT TIME ZONE 'UTC', :pg_fmt)"
                                day_expr = "to_char(to_timestamp(extract(epoch from timestamp) + :offset_sec) AT TIME ZONE 'UTC', 'YYYY-MM-DD')"
                                ok_expr = "SUM(CASE WHEN success IS TRUE THEN 1 ELSE 0 END)"
                                ts_params: dict[str, Any] = {
                                    "offset_sec": offset_sec,
                                    "pg_fmt": pg_fmt,
                                    "start_dt": start_dt,
                                    "end_dt": end_dt,
                                }
                                hm_params: dict[str, Any] = {
                                    "offset_sec": offset_sec,
                                    "heatmap_start_dt": heatmap_start_dt,
                                }
                            else:
                                mysql_fmt = "%Y-%m-%d %H:00" if granularity == "hour" else "%Y-%m-%d"
                                bucket_expr = "DATE_FORMAT(TIMESTAMPADD(MINUTE, :offset_min, timestamp), :mysql_fmt)"
                                day_expr = "DATE_FORMAT(TIMESTAMPADD(MINUTE, :offset_min, timestamp), '%Y-%m-%d')"
                                ok_expr = "SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END)"
                                ts_params = {
                                    "offset_min": offset_min,
                                    "mysql_fmt": mysql_fmt,
                                    "start_dt": start_dt,
                                    "end_dt": end_dt,
                                }
                                hm_params = {
                                    "offset_min": offset_min,
                                    "heatmap_start_dt": heatmap_start_dt,
                                }

                            if not heatmap_only:
                                ts_sql = f"""
                                    SELECT
                                        {bucket_expr} AS bucket,
                                        COALESCE(model, 'unknown') AS model,
                                        COALESCE(provider, 'unknown') AS provider,
                                        COALESCE(api_key, '') AS api_key,
                                        MAX(api_key_name) AS api_key_name,
                                        MAX(api_key_group) AS api_key_group,
                                        MAX(timestamp) AS last_used,
                                        COUNT(*) AS req_count,
                                        {ok_expr} AS ok_count,
                                        SUM(COALESCE(prompt_tokens, 0)) AS prompt_tokens,
                                        SUM(COALESCE(completion_tokens, 0)) AS completion_tokens,
                                        SUM(COALESCE(total_tokens, 0)) AS total_tokens,
                                        SUM(COALESCE(cached_tokens, 0)) AS cached_tokens,
                                        SUM(COALESCE(cache_creation_tokens, 0)) AS cache_creation_tokens,
                                        SUM((COALESCE(prompt_tokens, 0) * COALESCE(prompt_price, 0.0) + COALESCE(completion_tokens, 0) * COALESCE(completion_price, 0.0)) / 1000000.0) AS recorded_cost,
                                        SUM(CASE WHEN process_time > 0 THEN process_time ELSE 0 END) AS sum_pt,
                                        SUM(CASE WHEN process_time > 0 THEN 1 ELSE 0 END) AS cnt_pt,
                                        SUM(CASE WHEN first_response_time > 0 THEN first_response_time ELSE 0 END) AS sum_frt,
                                        SUM(CASE WHEN first_response_time > 0 THEN 1 ELSE 0 END) AS cnt_frt,
                                        SUM(CASE WHEN completion_tokens > 0 AND process_time > 0 THEN completion_tokens ELSE 0 END) AS gen_comp_tokens,
                                        SUM(CASE WHEN completion_tokens > 0 AND process_time > 0 THEN
                                            CASE WHEN first_response_time IS NOT NULL AND (process_time - first_response_time) >= 0.1
                                                 THEN (process_time - first_response_time)
                                                 ELSE process_time
                                            END
                                        ELSE 0 END) AS gen_duration
                                    FROM request_stats
                                    WHERE timestamp >= :start_dt AND timestamp <= :end_dt
                                    GROUP BY 1, 2, 3, 4
                                    ORDER BY 1 ASC
                                """
                                ts_rows = (await session.execute(sa_text(ts_sql), ts_params)).mappings().all()

                                recent_rows_all = (await session.execute(
                                    select(
                                        RequestStat.id,
                                        RequestStat.timestamp,
                                        RequestStat.model,
                                        RequestStat.provider,
                                        RequestStat.api_key,
                                        RequestStat.api_key_name,
                                        RequestStat.api_key_group,
                                        RequestStat.prompt_tokens,
                                        RequestStat.completion_tokens,
                                        RequestStat.total_tokens,
                                        RequestStat.cached_tokens,
                                        RequestStat.process_time,
                                        RequestStat.first_response_time,
                                        RequestStat.success,
                                        RequestStat.status_code,
                                    )
                                    .where(RequestStat.timestamp >= start_dt, RequestStat.timestamp <= end_dt)
                                    .order_by(RequestStat.timestamp.desc(), RequestStat.id.desc())
                                    .limit(fetch_recent_limit)
                                )).mappings().all()
                                recent_rows = [r for r in recent_rows_all if _matches_row(r)][:recent_limit]

                            if need_db_heatmap:
                                hm_select_cols = (
                                    "COALESCE(model, 'unknown') AS model, COALESCE(provider, 'unknown') AS provider, COALESCE(api_key, '') AS api_key,"
                                    if has_any_filter
                                    else ""
                                )
                                hm_group_cols = "GROUP BY 1, 2, 3, 4" if has_any_filter else "GROUP BY 1"
                                hm_sql = f"""
                                    SELECT
                                        {day_expr} AS day,
                                        {hm_select_cols}
                                        COUNT(*) AS req_count,
                                        SUM(COALESCE(total_tokens, 0)) AS total_tokens
                                    FROM request_stats
                                    WHERE timestamp >= :heatmap_start_dt
                                    {hm_group_cols}
                                    ORDER BY 1 ASC
                                """
                                heatmap_rows = (await session.execute(sa_text(hm_sql), hm_params)).mappings().all()
                            sql_pushdown_ok = True
                    except Exception as pushdown_err:
                        logger.debug(f"Dashboard SQL pushdown fallback ({db_type}): {pushdown_err}")
                        sql_pushdown_ok = False

                if not sql_pushdown_ok:
                    if not heatmap_only:
                        raw_window_rows = (await session.execute(
                            select(
                                RequestStat.id,
                                RequestStat.timestamp,
                                RequestStat.model,
                                RequestStat.provider,
                                RequestStat.api_key,
                                RequestStat.api_key_name,
                                RequestStat.api_key_group,
                                RequestStat.success,
                                RequestStat.status_code,
                                RequestStat.prompt_tokens,
                                RequestStat.completion_tokens,
                                RequestStat.total_tokens,
                                RequestStat.cached_tokens,
                                RequestStat.cache_creation_tokens,
                                RequestStat.prompt_price,
                                RequestStat.completion_price,
                                RequestStat.process_time,
                                RequestStat.first_response_time,
                            )
                            .where(RequestStat.timestamp >= start_dt, RequestStat.timestamp <= end_dt)
                            .order_by(RequestStat.timestamp.desc(), RequestStat.id.desc())
                        )).mappings().all()

                        ts_agg: dict[tuple[str, str, str, str], dict[str, Any]] = {}
                        recent_rows = []
                        for r in raw_window_rows:
                            ts_dt = parse_d1_datetime(r.get("timestamp")) or start_dt
                            b_str = ts_dt.astimezone(local_tz).strftime(bucket_fmt)
                            m_str = str(r.get("model") or "unknown")
                            p_str = str(r.get("provider") or "unknown")
                            k_str = str(r.get("api_key") or "")
                            pt = _safe_float(r.get("process_time"))
                            frt = _safe_float(r.get("first_response_time"))
                            ptok = _safe_int(r.get("prompt_tokens"))
                            ctok = _safe_int(r.get("completion_tokens"))
                            ttok = _safe_int(r.get("total_tokens")) or (ptok + ctok)
                            catok = _safe_int(r.get("cached_tokens"))
                            cctok = _safe_int(r.get("cache_creation_tokens"))
                            p_price = _safe_float(r.get("prompt_price"))
                            c_price = _safe_float(r.get("completion_price"))
                            ok_flag = 1 if _bool_from_db(r.get("success")) else 0
                            gen_dur = (pt - frt) if (frt > 0 and (pt - frt) >= 0.1) else pt

                            g_key = (b_str, m_str, p_str, k_str)
                            g = ts_agg.get(g_key)
                            if g is None:
                                g = {
                                    "bucket": b_str,
                                    "model": m_str,
                                    "provider": p_str,
                                    "api_key": k_str,
                                    "api_key_name": r.get("api_key_name"),
                                    "api_key_group": r.get("api_key_group"),
                                    "last_used": ts_dt.isoformat(),
                                    "req_count": 0,
                                    "ok_count": 0,
                                    "prompt_tokens": 0,
                                    "completion_tokens": 0,
                                    "total_tokens": 0,
                                    "cached_tokens": 0,
                                    "cache_creation_tokens": 0,
                                    "recorded_cost": 0.0,
                                    "sum_pt": 0.0,
                                    "cnt_pt": 0,
                                    "sum_frt": 0.0,
                                    "cnt_frt": 0,
                                    "gen_comp_tokens": 0,
                                    "gen_duration": 0.0,
                                }
                                ts_agg[g_key] = g
                            if not g["api_key_name"] and r.get("api_key_name"):
                                g["api_key_name"] = r.get("api_key_name")
                            if not g["api_key_group"] and r.get("api_key_group"):
                                g["api_key_group"] = r.get("api_key_group")
                            g["req_count"] += 1
                            g["ok_count"] += ok_flag
                            g["prompt_tokens"] += ptok
                            g["completion_tokens"] += ctok
                            g["total_tokens"] += ttok
                            g["cached_tokens"] += catok
                            g["cache_creation_tokens"] += cctok
                            g["recorded_cost"] += (ptok * p_price + ctok * c_price) / 1_000_000.0
                            if pt > 0:
                                g["sum_pt"] += pt
                                g["cnt_pt"] += 1
                            if frt > 0:
                                g["sum_frt"] += frt
                                g["cnt_frt"] += 1
                            if ctok > 0 and pt > 0 and gen_dur > 0:
                                g["gen_comp_tokens"] += ctok
                                g["gen_duration"] += gen_dur

                            if len(recent_rows) < recent_limit and _matches_row(r):
                                recent_rows.append(r)

                        ts_rows = sorted(ts_agg.values(), key=lambda x: x["bucket"])
                    if need_db_heatmap:
                        raw_hm_rows = (await session.execute(
                            select(
                                RequestStat.timestamp,
                                RequestStat.model,
                                RequestStat.provider,
                                RequestStat.api_key,
                                RequestStat.total_tokens,
                            ).where(RequestStat.timestamp >= heatmap_start_dt)
                        )).mappings().all()
                        hm_agg: dict[tuple[str, ...], dict[str, Any]] = {}
                        for hr in raw_hm_rows:
                            ts_dt = parse_d1_datetime(hr.get("timestamp"))
                            if not ts_dt:
                                continue
                            day_str = ts_dt.astimezone(local_tz).strftime("%Y-%m-%d")
                            m_str = str(hr.get("model") or "unknown")
                            p_str = str(hr.get("provider") or "unknown")
                            k_str = str(hr.get("api_key") or "")
                            hk = (day_str, m_str, p_str, k_str) if has_any_filter else (day_str,)
                            he = hm_agg.setdefault(hk, {
                                "day": day_str,
                                "model": m_str,
                                "provider": p_str,
                                "api_key": k_str,
                                "req_count": 0,
                                "total_tokens": 0,
                            })
                            he["req_count"] += 1
                            he["total_tokens"] += _safe_int(hr.get("total_tokens"))
                        heatmap_rows = list(hm_agg.values())

                if not heatmap_only:
                    channel_rows = (await session.execute(
                        select(
                            ChannelStat.provider,
                            func.count().label("total"),
                            func.sum(case((ChannelStat.success, 1), else_=0)).label("success_count"),
                        )
                        .where(ChannelStat.timestamp >= start_dt, ChannelStat.timestamp <= end_dt)
                        .group_by(ChannelStat.provider)
                    )).mappings().all()
                    endpoint_rows = (await session.execute(
                        select(RequestStat.endpoint, func.count().label("count"))
                        .where(RequestStat.timestamp >= start_dt, RequestStat.timestamp <= end_dt)
                        .group_by(RequestStat.endpoint)
                        .order_by(desc("count"))
                        .limit(12)
                    )).mappings().all()

    if heatmap_only:
        return JSONResponse(content={
            "activity_heatmap": build_activity_heatmap_payload(
                heatmap_start_local=heatmap_start_local,
                has_any_filter=has_any_filter,
                matches_row=_matches_row,
                heatmap_rows=list(heatmap_rows),
                need_db_heatmap=need_db_heatmap,
                cached_heatmap_payload=cached_heatmap_payload,
                heatmap_cache=_DASHBOARD_HEATMAP_CACHE,
                hm_cache_key=hm_cache_key,
                now_mono=now_mono,
            )
        })

    payload = aggregate_dashboard_overview_payload(
        rk=rk,
        granularity=granularity,
        start_dt=start_dt,
        end_dt=end_dt,
        heatmap_start_local=heatmap_start_local,
        has_any_filter=has_any_filter,
        filter_models=filter_models,
        provider_matches=_provider_matches,
        key_matches=_key_matches,
        matches_row=_matches_row,
        resolve_key_identity=_resolve_key_identity,
        row_cost_usd=_row_cost_usd,
        ts_rows=list(ts_rows),
        recent_rows=list(recent_rows),
        heatmap_rows=list(heatmap_rows),
        channel_rows=list(channel_rows),
        endpoint_rows=list(endpoint_rows),
        need_db_heatmap=need_db_heatmap,
        cached_heatmap_payload=cached_heatmap_payload,
        heatmap_cache=_DASHBOARD_HEATMAP_CACHE,
        hm_cache_key=hm_cache_key,
        now_mono=now_mono,
    )
    return JSONResponse(content=payload)
