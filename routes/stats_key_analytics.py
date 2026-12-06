"""
Key Analytics（API Key 用量分析与 IP/模型下钻）路由处理模块。

通过 routes.stats 门面读取 DISABLE_DATABASE / DB_TYPE / async_session_scope / get_app，
保证测试对 routes.stats 模块属性的 monkeypatch 完全生效。
"""

from datetime import datetime
import sys
from typing import Literal, Optional

from fastapi import Depends, HTTPException, Query, Request
from sqlalchemy import case, desc, func, select

from core.d1_client import format_d1_datetime
from db import RequestStat
from routes.deps import verify_admin_api_key
from routes.logs import _to_optional_int
from routes.stats_models import (
    KeyAnalyticsDetailResponse,
    KeyAnalyticsIpDetailResponse,
    KeyAnalyticsIpDistributionItem,
    KeyAnalyticsIpTrendEntry,
    KeyAnalyticsModelDistributionItem,
    KeyAnalyticsModelTrendEntry,
    KeyAnalyticsOverview,
    KeyAnalyticsRecentErrorItem,
    KeyAnalyticsSummaryItem,
    KeyAnalyticsSummaryResponse,
    _build_key_analytics_time_range,
    _key_analytics_cost_sql,
    _key_analytics_hash,
    _key_analytics_prefix,
    _key_analytics_sa_cost_expr,
    _key_analytics_summary_from_row,
    _safe_float,
    _safe_int,
    _stringify_datetime,
)


def _facade():
    return sys.modules["routes.stats"]


async def _resolve_key_analytics_target(
    key_hash: str,
    start_dt: datetime,
    end_dt: datetime,
) -> tuple[str, Optional[str], Optional[str]]:
    """在所选时间范围内把安全哈希解析为数据库保存的 API Key。"""
    facade = _facade()
    normalized_hash = (key_hash or "").strip().lower()
    if not normalized_hash:
        raise HTTPException(status_code=400, detail="key_hash is required.")

    if (facade.DB_TYPE or "sqlite").lower() == "d1":
        from db import d1_client
        if d1_client is None:
            raise HTTPException(status_code=503, detail="D1 client is not initialized.")
        rows = await d1_client.query_all(
            "SELECT api_key, MAX(api_key_name) AS api_key_name, MAX(api_key_group) AS api_key_group "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? "
            "AND api_key IS NOT NULL AND api_key != '' GROUP BY api_key",
            [format_d1_datetime(start_dt), format_d1_datetime(end_dt)],
        )
    else:
        async with facade.async_session_scope() as session:
            result = await session.execute(
                select(
                    RequestStat.api_key.label("api_key"),
                    func.max(RequestStat.api_key_name).label("api_key_name"),
                    func.max(RequestStat.api_key_group).label("api_key_group"),
                )
                .where(
                    RequestStat.timestamp >= start_dt,
                    RequestStat.timestamp <= end_dt,
                    RequestStat.api_key.isnot(None),
                    RequestStat.api_key != "",
                )
                .group_by(RequestStat.api_key)
            )
            rows = result.mappings().all()

    for row in rows:
        api_key = str(row.get("api_key") or "")
        if _key_analytics_hash(api_key) == normalized_hash:
            return api_key, row.get("api_key_name"), row.get("api_key_group")
    raise HTTPException(status_code=404, detail="API key analytics target not found in the selected time range.")


async def get_key_analytics_summary(
    request: Request = None,
    token: str = Depends(verify_admin_api_key),
    hours: Optional[int] = Query(default=24, ge=1, le=8760),
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=500),
):
    """按 API Key 聚合请求用量。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        return KeyAnalyticsSummaryResponse(data=[], hours=hours or 24, limit=limit)

    start_dt, end_dt, effective_hours = _build_key_analytics_time_range(hours, start_datetime, end_datetime)
    db_type = (facade.DB_TYPE or "sqlite").lower()
    summary_meta = KeyAnalyticsOverview()

    if db_type == "d1":
        from db import d1_client
        if d1_client is None:
            return KeyAnalyticsSummaryResponse(data=[], summary=summary_meta, hours=effective_hours, limit=limit)

        cost_sql = _key_analytics_cost_sql()
        summary_rows = await d1_client.query_all(
            "SELECT COUNT(*) AS total_requests, "
            f"COALESCE(SUM({cost_sql}), 0.0) AS total_cost, "
            "COUNT(DISTINCT api_key) AS active_keys, "
            "COUNT(DISTINCT client_ip) AS active_ips "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? "
            "AND api_key IS NOT NULL AND api_key != ''",
            [format_d1_datetime(start_dt), format_d1_datetime(end_dt)],
        )
        summary_row = summary_rows[0] if summary_rows else {}
        summary_meta = KeyAnalyticsOverview(
            total_requests=_safe_int(summary_row.get("total_requests")),
            total_cost=round(_safe_float(summary_row.get("total_cost")), 8),
            active_keys=_safe_int(summary_row.get("active_keys")),
            active_ips=_safe_int(summary_row.get("active_ips")),
        )
        sql = (
            "SELECT api_key, MAX(api_key_name) AS api_key_name, MAX(api_key_group) AS api_key_group, "
            "COUNT(*) AS total_requests, "
            "SUM(CASE WHEN status_code < 400 THEN 1 ELSE 0 END) AS success_count, "
            "COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens, "
            "COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens, "
            f"COALESCE(SUM({cost_sql}), 0.0) AS total_cost, "
            "COUNT(DISTINCT client_ip) AS unique_ips, "
            "COUNT(DISTINCT model) AS unique_models, "
            "MAX(timestamp) AS last_used "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? "
            "AND api_key IS NOT NULL AND api_key != '' "
            "GROUP BY api_key ORDER BY total_requests DESC LIMIT ?"
        )
        rows = await d1_client.query_all(sql, [format_d1_datetime(start_dt), format_d1_datetime(end_dt), limit])
    else:
        async with facade.async_session_scope() as session:
            cost_expr = _key_analytics_sa_cost_expr()
            summary_query = (
                select(
                    func.count(RequestStat.id).label("total_requests"),
                    func.coalesce(func.sum(cost_expr), 0.0).label("total_cost"),
                    func.count(func.distinct(RequestStat.api_key)).label("active_keys"),
                    func.count(func.distinct(RequestStat.client_ip)).label("active_ips"),
                )
                .where(
                    RequestStat.timestamp >= start_dt,
                    RequestStat.timestamp <= end_dt,
                    RequestStat.api_key.isnot(None),
                    RequestStat.api_key != "",
                )
            )
            summary_result = await session.execute(summary_query)
            summary_row = summary_result.mappings().one_or_none() or {}
            summary_meta = KeyAnalyticsOverview(
                total_requests=_safe_int(summary_row.get("total_requests")),
                total_cost=round(_safe_float(summary_row.get("total_cost")), 8),
                active_keys=_safe_int(summary_row.get("active_keys")),
                active_ips=_safe_int(summary_row.get("active_ips")),
            )
            query = (
                select(
                    RequestStat.api_key.label("api_key"),
                    func.max(RequestStat.api_key_name).label("api_key_name"),
                    func.max(RequestStat.api_key_group).label("api_key_group"),
                    func.count(RequestStat.id).label("total_requests"),
                    func.sum(case((RequestStat.status_code < 400, 1), else_=0)).label("success_count"),
                    func.coalesce(func.sum(RequestStat.prompt_tokens), 0).label("total_prompt_tokens"),
                    func.coalesce(func.sum(RequestStat.completion_tokens), 0).label("total_completion_tokens"),
                    func.coalesce(func.sum(cost_expr), 0.0).label("total_cost"),
                    func.count(func.distinct(RequestStat.client_ip)).label("unique_ips"),
                    func.count(func.distinct(RequestStat.model)).label("unique_models"),
                    func.max(RequestStat.timestamp).label("last_used"),
                )
                .where(
                    RequestStat.timestamp >= start_dt,
                    RequestStat.timestamp <= end_dt,
                    RequestStat.api_key.isnot(None),
                    RequestStat.api_key != "",
                )
                .group_by(RequestStat.api_key)
                .order_by(desc("total_requests"))
                .limit(limit)
            )
            result = await session.execute(query)
            rows = result.mappings().all()

    data = [_key_analytics_summary_from_row(row) for row in rows]
    return KeyAnalyticsSummaryResponse(
        data=[KeyAnalyticsSummaryItem(**item) for item in data],
        summary=summary_meta,
        start_datetime=start_dt.isoformat(),
        end_datetime=end_dt.isoformat(),
        hours=effective_hours,
        limit=limit,
    )


async def get_key_analytics_ip_detail(
    key_hash: str,
    request: Request = None,
    ip: str = Query(min_length=1, max_length=128),
    token: str = Depends(verify_admin_api_key),
    hours: Optional[int] = Query(default=24, ge=1, le=8760),
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=100),
    granularity: Literal["hour", "day"] = Query(default="hour"),
):
    """按需返回单个 API Key、单个 IP 的模型与时间分布。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        raise HTTPException(status_code=503, detail="Database is disabled.")

    start_dt, end_dt, _effective_hours = _build_key_analytics_time_range(hours, start_datetime, end_datetime)
    normalized_hash = (key_hash or "").strip().lower()
    matched_api_key, _matched_name, _matched_group = await facade._resolve_key_analytics_target(
        normalized_hash, start_dt, end_dt
    )
    db_type = (facade.DB_TYPE or "sqlite").lower()

    if db_type == "d1":
        from db import d1_client
        cost_sql = _key_analytics_cost_sql()
        params = [format_d1_datetime(start_dt), format_d1_datetime(end_dt), matched_api_key, ip]
        model_rows = await d1_client.query_all(
            "SELECT model, COUNT(*) AS request_count, "
            "COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, "
            "COALESCE(SUM(completion_tokens), 0) AS completion_tokens, "
            f"COALESCE(SUM({cost_sql}), 0.0) AS cost, MAX(timestamp) AS last_used "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? AND api_key = ? AND client_ip = ? "
            "GROUP BY model ORDER BY request_count DESC LIMIT ?",
            [*params, limit],
        )
        time_group = "strftime('%Y-%m-%d 00:00:00', timestamp)" if granularity == "day" else "strftime('%Y-%m-%d %H:00:00', timestamp)"
        trend_rows = await d1_client.query_all(
            f"SELECT {time_group} AS time_bucket, COUNT(*) AS request_count, "
            "COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, "
            "COALESCE(SUM(completion_tokens), 0) AS completion_tokens, "
            f"COALESCE(SUM({cost_sql}), 0.0) AS cost, MAX(timestamp) AS last_used "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? AND api_key = ? AND client_ip = ? "
            "GROUP BY time_bucket ORDER BY time_bucket ASC",
            params,
        )
    else:
        async with facade.async_session_scope() as session:
            filters = (
                RequestStat.timestamp >= start_dt,
                RequestStat.timestamp <= end_dt,
                RequestStat.api_key == matched_api_key,
                RequestStat.client_ip == ip,
            )
            cost_expr = _key_analytics_sa_cost_expr()
            model_result = await session.execute(
                select(
                    RequestStat.model.label("model"),
                    func.count(RequestStat.id).label("request_count"),
                    func.coalesce(func.sum(RequestStat.prompt_tokens), 0).label("prompt_tokens"),
                    func.coalesce(func.sum(RequestStat.completion_tokens), 0).label("completion_tokens"),
                    func.coalesce(func.sum(cost_expr), 0.0).label("cost"),
                    func.max(RequestStat.timestamp).label("last_used"),
                )
                .where(*filters)
                .group_by(RequestStat.model)
                .order_by(desc("request_count"))
                .limit(limit)
            )
            model_rows = model_result.mappings().all()

            if db_type == "postgres":
                time_group = func.date_trunc(granularity, RequestStat.timestamp)
            elif db_type == "mysql":
                fmt = "%Y-%m-%d 00:00:00" if granularity == "day" else "%Y-%m-%d %H:00:00"
                time_group = func.date_format(RequestStat.timestamp, fmt)
            else:
                fmt = "%Y-%m-%d 00:00:00" if granularity == "day" else "%Y-%m-%d %H:00:00"
                time_group = func.strftime(fmt, RequestStat.timestamp)
            trend_result = await session.execute(
                select(
                    time_group.label("time_bucket"),
                    func.count(RequestStat.id).label("request_count"),
                    func.coalesce(func.sum(RequestStat.prompt_tokens), 0).label("prompt_tokens"),
                    func.coalesce(func.sum(RequestStat.completion_tokens), 0).label("completion_tokens"),
                    func.coalesce(func.sum(cost_expr), 0.0).label("cost"),
                    func.max(RequestStat.timestamp).label("last_used"),
                )
                .where(*filters)
                .group_by(time_group)
                .order_by(time_group.asc() if hasattr(time_group, "asc") else time_group)
            )
            trend_rows = trend_result.mappings().all()

    model_distribution = [
        KeyAnalyticsModelDistributionItem(
            model=row.get("model"),
            request_count=_safe_int(row.get("request_count")),
            prompt_tokens=_safe_int(row.get("prompt_tokens")),
            completion_tokens=_safe_int(row.get("completion_tokens")),
            cost=round(_safe_float(row.get("cost")), 8),
        )
        for row in model_rows
    ]
    trend = [
        KeyAnalyticsIpTrendEntry(
            timestamp=_stringify_datetime(row.get("time_bucket")) or str(row.get("time_bucket") or ""),
            request_count=_safe_int(row.get("request_count")),
            prompt_tokens=_safe_int(row.get("prompt_tokens")),
            completion_tokens=_safe_int(row.get("completion_tokens")),
            cost=round(_safe_float(row.get("cost")), 8),
        )
        for row in trend_rows
    ]
    last_used_value = max(
        (row.get("last_used") for row in trend_rows if row.get("last_used") is not None),
        key=lambda value: _stringify_datetime(value) or "",
        default=None,
    )
    request_app = request.scope.get("app") if request is not None else None
    quota_registry = getattr(request_app.state, "quota_registry", None) if request_app is not None else None
    quota_rules = quota_registry.get_ip_quota_breakdown(matched_api_key, ip) if quota_registry else []

    return KeyAnalyticsIpDetailResponse(
        key_hash=normalized_hash,
        ip=ip,
        request_count=sum(item.request_count for item in trend),
        prompt_tokens=sum(item.prompt_tokens for item in trend),
        completion_tokens=sum(item.completion_tokens for item in trend),
        cost=round(sum(item.cost for item in trend), 8),
        last_used=_stringify_datetime(last_used_value),
        model_distribution=model_distribution,
        trend=trend,
        quota_rules=quota_rules,
        granularity=granularity,
        start_datetime=start_dt.isoformat(),
        end_datetime=end_dt.isoformat(),
    )


async def get_key_analytics_detail(
    key_hash: str,
    request: Request = None,
    token: str = Depends(verify_admin_api_key),
    hours: Optional[int] = Query(default=24, ge=1, le=8760),
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=500),
    granularity: Literal["hour", "day"] = Query(default="hour"),
):
    """获取单个 API Key 的下钻分析。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        raise HTTPException(status_code=503, detail="Database is disabled.")

    normalized_hash = (key_hash or "").strip().lower()
    if not normalized_hash:
        raise HTTPException(status_code=400, detail="key_hash is required.")

    start_dt, end_dt, _effective_hours = _build_key_analytics_time_range(hours, start_datetime, end_datetime)
    db_type = (facade.DB_TYPE or "sqlite").lower()
    cost_sql = _key_analytics_cost_sql()

    matched_api_key, matched_name, matched_group = await facade._resolve_key_analytics_target(
        normalized_hash, start_dt, end_dt
    )

    if db_type == "d1":
        from db import d1_client
        base_params = [format_d1_datetime(start_dt), format_d1_datetime(end_dt)]
        detail_params = [*base_params, matched_api_key]
        ip_rows = await d1_client.query_all(
            "SELECT client_ip AS ip, COUNT(*) AS request_count, MAX(timestamp) AS last_used "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? AND api_key = ? "
            "GROUP BY client_ip ORDER BY request_count DESC LIMIT ?",
            [*detail_params, limit],
        )
        model_rows = await d1_client.query_all(
            "SELECT model, COUNT(*) AS request_count, "
            "COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, "
            "COALESCE(SUM(completion_tokens), 0) AS completion_tokens, "
            f"COALESCE(SUM({cost_sql}), 0.0) AS cost "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? AND api_key = ? "
            "GROUP BY model ORDER BY request_count DESC LIMIT ?",
            [*detail_params, limit],
        )
        time_group = "strftime('%Y-%m-%d 00:00:00', timestamp)" if granularity == "day" else "strftime('%Y-%m-%d %H:00:00', timestamp)"
        trend_rows = await d1_client.query_all(
            f"SELECT {time_group} AS time_bucket, model, COUNT(*) AS request_count, "
            "COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, "
            "COALESCE(SUM(completion_tokens), 0) AS completion_tokens, "
            f"COALESCE(SUM({cost_sql}), 0.0) AS cost "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? AND api_key = ? "
            "GROUP BY time_bucket, model ORDER BY time_bucket ASC",
            detail_params,
        )
        error_rows = await d1_client.query_all(
            "SELECT timestamp, model, status_code, provider "
            "FROM request_stats WHERE timestamp >= ? AND timestamp <= ? AND api_key = ? "
            "AND status_code >= 400 ORDER BY timestamp DESC LIMIT 20",
            detail_params,
        )
    else:
        async with facade.async_session_scope() as session:
            filters = (
                RequestStat.timestamp >= start_dt,
                RequestStat.timestamp <= end_dt,
                RequestStat.api_key == matched_api_key,
            )
            cost_expr = _key_analytics_sa_cost_expr()

            ip_result = await session.execute(
                select(
                    RequestStat.client_ip.label("ip"),
                    func.count(RequestStat.id).label("request_count"),
                    func.max(RequestStat.timestamp).label("last_used"),
                )
                .where(*filters)
                .group_by(RequestStat.client_ip)
                .order_by(desc("request_count"))
                .limit(limit)
            )
            ip_rows = ip_result.mappings().all()

            model_result = await session.execute(
                select(
                    RequestStat.model.label("model"),
                    func.count(RequestStat.id).label("request_count"),
                    func.coalesce(func.sum(RequestStat.prompt_tokens), 0).label("prompt_tokens"),
                    func.coalesce(func.sum(RequestStat.completion_tokens), 0).label("completion_tokens"),
                    func.coalesce(func.sum(cost_expr), 0.0).label("cost"),
                )
                .where(*filters)
                .group_by(RequestStat.model)
                .order_by(desc("request_count"))
                .limit(limit)
            )
            model_rows = model_result.mappings().all()

            if db_type == "postgres":
                time_group = func.date_trunc(granularity, RequestStat.timestamp)
            elif db_type == "mysql":
                fmt = "%Y-%m-%d 00:00:00" if granularity == "day" else "%Y-%m-%d %H:00:00"
                time_group = func.date_format(RequestStat.timestamp, fmt)
            else:
                fmt = "%Y-%m-%d 00:00:00" if granularity == "day" else "%Y-%m-%d %H:00:00"
                time_group = func.strftime(fmt, RequestStat.timestamp)

            trend_result = await session.execute(
                select(
                    time_group.label("time_bucket"),
                    RequestStat.model.label("model"),
                    func.count(RequestStat.id).label("request_count"),
                    func.coalesce(func.sum(RequestStat.prompt_tokens), 0).label("prompt_tokens"),
                    func.coalesce(func.sum(RequestStat.completion_tokens), 0).label("completion_tokens"),
                    func.coalesce(func.sum(cost_expr), 0.0).label("cost"),
                )
                .where(*filters)
                .group_by(time_group, RequestStat.model)
                .order_by(time_group.asc() if hasattr(time_group, "asc") else time_group)
            )
            trend_rows = trend_result.mappings().all()

            error_result = await session.execute(
                select(
                    RequestStat.timestamp.label("timestamp"),
                    RequestStat.model.label("model"),
                    RequestStat.status_code.label("status_code"),
                    RequestStat.provider.label("provider"),
                )
                .where(*filters, RequestStat.status_code >= 400)
                .order_by(RequestStat.timestamp.desc())
                .limit(20)
            )
            error_rows = error_result.mappings().all()

    from core.ip_blacklist import is_ip_blacklisted
    app = request.app if request is not None else facade.get_app()
    global_bl = getattr(app.state, "global_ip_blacklist", None)
    key_bls = getattr(app.state, "api_key_ip_blacklists", []) or []
    _api_keys = getattr(app.state, "config", {}).get("api_keys", [])
    _key_bl = None
    for _ki, _kobj in enumerate(_api_keys):
        if isinstance(_kobj, dict) and str(_kobj.get("api", "")).strip() == (matched_api_key or "").strip():
            _key_bl = key_bls[_ki] if _ki < len(key_bls) else None
            break

    def _is_ip_blocked(ip_str):
        if not ip_str:
            return False
        if is_ip_blacklisted(global_bl, ip_str):
            return True
        if _key_bl and is_ip_blacklisted(_key_bl, ip_str):
            return True
        return False

    quota_registry = getattr(app.state, "quota_registry", None)
    ip_distribution = [
        KeyAnalyticsIpDistributionItem(
            ip=row.get("ip"),
            request_count=_safe_int(row.get("request_count")),
            last_used=_stringify_datetime(row.get("last_used")),
            blocked=_is_ip_blocked(row.get("ip")),
            quota_summary=(
                quota_registry.get_ip_quota_summary(matched_api_key, str(row.get("ip") or ""))
                if quota_registry and row.get("ip") else None
            ),
        )
        for row in ip_rows
    ]
    model_distribution = [
        KeyAnalyticsModelDistributionItem(
            model=row.get("model"),
            request_count=_safe_int(row.get("request_count")),
            prompt_tokens=_safe_int(row.get("prompt_tokens")),
            completion_tokens=_safe_int(row.get("completion_tokens")),
            cost=round(_safe_float(row.get("cost")), 8),
        )
        for row in model_rows
    ]
    model_trend = [
        KeyAnalyticsModelTrendEntry(
            timestamp=_stringify_datetime(row.get("time_bucket")) or str(row.get("time_bucket") or ""),
            model=row.get("model") or "unknown",
            request_count=_safe_int(row.get("request_count")),
            prompt_tokens=_safe_int(row.get("prompt_tokens")),
            completion_tokens=_safe_int(row.get("completion_tokens")),
            cost=round(_safe_float(row.get("cost")), 8),
        )
        for row in trend_rows
    ]
    _model_counts: dict = {}
    for entry in model_trend:
        _model_counts[entry.model] = _model_counts.get(entry.model, 0) + entry.request_count
    model_trend_models = sorted(_model_counts, key=lambda m: -_model_counts[m])[:8]
    recent_errors = [
        KeyAnalyticsRecentErrorItem(
            timestamp=_stringify_datetime(row.get("timestamp")),
            model=row.get("model"),
            status_code=_to_optional_int(row.get("status_code")),
            provider=row.get("provider"),
        )
        for row in error_rows
    ]

    return KeyAnalyticsDetailResponse(
        key_hash=normalized_hash,
        api_key_prefix=_key_analytics_prefix(matched_api_key or ""),
        api_key_name=matched_name,
        api_key_group=matched_group,
        ip_distribution=ip_distribution,
        model_distribution=model_distribution,
        model_trend=model_trend,
        model_trend_models=model_trend_models,
        recent_errors=recent_errors,
        granularity=granularity,
        start_datetime=start_dt.isoformat(),
        end_datetime=end_dt.isoformat(),
    )
