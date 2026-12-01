"""
Stats 统计和使用量路由门面模块。

职责拆分说明：
- Pydantic 响应/请求模型与标量/SQL 表达式辅助函数 -> routes.stats_models
- API Key 用量分析与 IP/模型下钻端点 -> routes.stats_key_analytics
- 用量分析、模型趋势、Token 汇总与渠道 Key 排名端点 -> routes.stats_usage
- 全局概览 /v1/stats、额度状态/重置/充值、Provider 活跃度与价格批量解析 -> 本文件（routes.stats）

本模块统一注册所有路由并重导出全部模型与处理函数，保持外部导入与测试 monkeypatch 完全兼容。
"""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import logging
import time as _time
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import case, desc, func, select

from core.auth import resolve_api_key_index
from core.d1_client import format_d1_datetime, parse_d1_datetime  # noqa: F401
from core.key_hierarchy import raw_key_config
from core.stats import (
    compute_total_cost_from_db,
    get_usage_data,
    key_history_filter,
    key_history_sql,
    update_paid_api_keys_states,
)
from db import ChannelStat, DB_TYPE, DISABLE_DATABASE, RequestStat, async_session_scope
from routes.deps import get_app, rate_limit_dependency, verify_admin_api_key, verify_api_key
from routes.logs import _to_optional_float, _to_optional_int, parse_datetime_input  # noqa: F401
from routes.stats_key_analytics import (
    _resolve_key_analytics_target,
    get_key_analytics_detail,
    get_key_analytics_ip_detail,
    get_key_analytics_summary,
)
from routes.stats_models import (
    ApiKeyState,
    ApiKeysStatesResponse,
    ChannelKeyRanking,
    ChannelKeyRankingsResponse,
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
    QueryDetails,
    QuotaResetRequest,
    TokenInfo,
    TokenUsageEntry,
    TokenUsageResponse,
    _bool_from_db,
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
from routes.stats_usage import (
    get_channel_key_rankings,
    get_model_trend,
    get_token_usage,
    get_usage_analysis,
)

router = APIRouter()


@router.get("/v1/stats", dependencies=[Depends(rate_limit_dependency)])
async def get_stats(
    request: Request,
    token: str = Depends(verify_admin_api_key),
    hours: int = Query(default=24, ge=1, le=720, description="Number of hours to look back for stats (1-720)"),
):
    """获取最近 N 小时各个渠道与模型的使用情况和成功率统计。"""
    if DISABLE_DATABASE:
        return JSONResponse(content={"stats": {}})

    start_time = datetime.now(timezone.utc) - timedelta(hours=hours)
    total_cost = 0.0

    if (DB_TYPE or "sqlite").lower() == "d1":
        from db import d1_client
        if d1_client is None:
            return JSONResponse(content={"stats": {}})

        channel_model_rows = await d1_client.query_all(
            "SELECT provider, model, COUNT(*) AS total, "
            "SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS success_count "
            "FROM channel_stats WHERE timestamp >= ? GROUP BY provider, model",
            [start_time],
        )
        channel_rows = await d1_client.query_all(
            "SELECT provider, COUNT(*) AS total, "
            "SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS success_count "
            "FROM channel_stats WHERE timestamp >= ? GROUP BY provider",
            [start_time],
        )
        model_rows = await d1_client.query_all(
            "SELECT model, COUNT(*) AS count FROM channel_stats "
            "WHERE timestamp >= ? GROUP BY model ORDER BY count DESC",
            [start_time],
        )
        endpoint_rows = await d1_client.query_all(
            "SELECT endpoint, COUNT(*) AS count FROM request_stats "
            "WHERE timestamp >= ? GROUP BY endpoint ORDER BY count DESC",
            [start_time],
        )
        ip_rows = await d1_client.query_all(
            "SELECT client_ip, COUNT(*) AS count FROM request_stats "
            "WHERE timestamp >= ? GROUP BY client_ip ORDER BY count DESC",
            [start_time],
        )

        channel_model_stats = [
            {
                "provider": row.get("provider"),
                "model": row.get("model"),
                "total": int(row.get("total") or 0),
                "success_count": int(row.get("success_count") or 0),
            }
            for row in channel_model_rows
        ]
        channel_stats = [
            {
                "provider": row.get("provider"),
                "total": int(row.get("total") or 0),
                "success_count": int(row.get("success_count") or 0),
            }
            for row in channel_rows
        ]
        model_stats = [
            {"model": row.get("model"), "count": int(row.get("count") or 0)}
            for row in model_rows
        ]
        endpoint_stats = [
            {"endpoint": row.get("endpoint"), "count": int(row.get("count") or 0)}
            for row in endpoint_rows
        ]
        ip_stats = [
            {"client_ip": row.get("client_ip"), "count": int(row.get("count") or 0)}
            for row in ip_rows
        ]
    else:
        async with async_session_scope() as session:
            channel_model_stats_rs = await session.execute(
                select(
                    ChannelStat.provider,
                    ChannelStat.model,
                    func.count().label('total'),
                    func.sum(case((ChannelStat.success, 1), else_=0)).label('success_count'),
                )
                .where(ChannelStat.timestamp >= start_time)
                .group_by(ChannelStat.provider, ChannelStat.model)
            )
            channel_model_stats = [
                {
                    "provider": stat.provider,
                    "model": stat.model,
                    "total": int(stat.total or 0),
                    "success_count": int(stat.success_count or 0),
                }
                for stat in channel_model_stats_rs.fetchall()
            ]

            channel_stats_rs = await session.execute(
                select(
                    ChannelStat.provider,
                    func.count().label('total'),
                    func.sum(case((ChannelStat.success, 1), else_=0)).label('success_count'),
                )
                .where(ChannelStat.timestamp >= start_time)
                .group_by(ChannelStat.provider)
            )
            channel_stats = [
                {
                    "provider": stat.provider,
                    "total": int(stat.total or 0),
                    "success_count": int(stat.success_count or 0),
                }
                for stat in channel_stats_rs.fetchall()
            ]

            model_stats_rs = await session.execute(
                select(ChannelStat.model, func.count().label('count'))
                .where(ChannelStat.timestamp >= start_time)
                .group_by(ChannelStat.model)
                .order_by(desc('count'))
            )
            model_stats = [{"model": stat.model, "count": int(stat.count or 0)} for stat in model_stats_rs.fetchall()]

            endpoint_stats_rs = await session.execute(
                select(RequestStat.endpoint, func.count().label('count'))
                .where(RequestStat.timestamp >= start_time)
                .group_by(RequestStat.endpoint)
                .order_by(desc('count'))
            )
            endpoint_stats = [
                {"endpoint": stat.endpoint, "count": int(stat.count or 0)}
                for stat in endpoint_stats_rs.fetchall()
            ]

            ip_stats_rs = await session.execute(
                select(RequestStat.client_ip, func.count().label('count'))
                .where(RequestStat.timestamp >= start_time)
                .group_by(RequestStat.client_ip)
                .order_by(desc('count'))
            )
            ip_stats = [{"client_ip": stat.client_ip, "count": int(stat.count or 0)} for stat in ip_stats_rs.fetchall()]

    try:
        total_cost = await compute_total_cost_from_db(start_dt_obj=start_time)
    except Exception:
        total_cost = 0.0

    stats = {
        "time_range": f"Last {hours} hours",
        "channel_model_success_rates": [
            {
                "provider": stat.get("provider"),
                "model": stat.get("model"),
                "success_rate": (stat.get("success_count", 0) / stat.get("total", 0)) if stat.get("total", 0) > 0 else 0,
                "total_requests": stat.get("total", 0),
            }
            for stat in sorted(
                channel_model_stats,
                key=lambda x: (x.get("success_count", 0) / x.get("total", 0)) if x.get("total", 0) > 0 else 0,
                reverse=True,
            )
        ],
        "channel_success_rates": [
            {
                "provider": stat.get("provider"),
                "success_rate": (stat.get("success_count", 0) / stat.get("total", 0)) if stat.get("total", 0) > 0 else 0,
                "total_requests": stat.get("total", 0),
            }
            for stat in sorted(
                channel_stats,
                key=lambda x: (x.get("success_count", 0) / x.get("total", 0)) if x.get("total", 0) > 0 else 0,
                reverse=True,
            )
        ],
        "model_request_counts": [{"model": stat.get("model"), "count": stat.get("count", 0)} for stat in model_stats],
        "endpoint_request_counts": [{"endpoint": stat.get("endpoint"), "count": stat.get("count", 0)} for stat in endpoint_stats],
        "ip_request_counts": [{"ip": stat.get("client_ip"), "count": stat.get("count", 0)} for stat in ip_stats],
        "total_cost": round(total_cost, 6),
    }

    return JSONResponse(content=stats)


# ── 注册拆分后的分析与统计子模块路由 ──
router.add_api_route(
    "/v1/stats/key_analytics/summary",
    get_key_analytics_summary,
    methods=["GET"],
    response_model=KeyAnalyticsSummaryResponse,
    dependencies=[Depends(rate_limit_dependency)],
)
router.add_api_route(
    "/v1/stats/key_analytics/{key_hash}/ip",
    get_key_analytics_ip_detail,
    methods=["GET"],
    response_model=KeyAnalyticsIpDetailResponse,
    dependencies=[Depends(rate_limit_dependency)],
)
router.add_api_route(
    "/v1/stats/key_analytics/{key_hash}",
    get_key_analytics_detail,
    methods=["GET"],
    response_model=KeyAnalyticsDetailResponse,
    dependencies=[Depends(rate_limit_dependency)],
)
router.add_api_route(
    "/v1/stats/usage_analysis",
    get_usage_analysis,
    methods=["GET"],
    dependencies=[Depends(rate_limit_dependency)],
)
router.add_api_route(
    "/v1/stats/model_trend",
    get_model_trend,
    methods=["GET"],
    dependencies=[Depends(rate_limit_dependency)],
)
router.add_api_route(
    "/v1/token_usage",
    get_token_usage,
    methods=["GET"],
    response_model=TokenUsageResponse,
    dependencies=[Depends(rate_limit_dependency)],
)
router.add_api_route(
    "/v1/channel_key_rankings",
    get_channel_key_rankings,
    methods=["GET"],
    response_model=ChannelKeyRankingsResponse,
    dependencies=[Depends(rate_limit_dependency)],
)


# ── 额度状态、配额重置与余额充值 ──

@router.get("/v1/api_keys_states", dependencies=[Depends(rate_limit_dependency)])
async def api_keys_states(token: str = Depends(verify_admin_api_key)):
    """获取所有付费 API key 的状态及统一配额状态。"""
    app = get_app()
    states_dict = {}
    for key, state in app.state.paid_api_keys_states.items():
        states_dict[key] = ApiKeyState(
            credits=state["credits"],
            created_at=state["created_at"],
            all_tokens_info=state["all_tokens_info"],
            total_cost=state["total_cost"],
            enabled=state["enabled"],
        )

    quota_states = {}
    quota_registry = getattr(app.state, 'quota_registry', None)
    if quota_registry:
        for kc in (app.state.config or {}).get('api_keys', []):
            api = kc.get('api', '')
            if api and quota_registry.has_quota(api):
                quota_states[api] = quota_registry.get_key_status(api)

    response = ApiKeysStatesResponse(api_keys_states=states_dict)
    resp_dict = response.model_dump()
    resp_dict['quota_states'] = quota_states
    return resp_dict


@router.post("/v1/api_keys/quota/reset", dependencies=[Depends(rate_limit_dependency)])
async def reset_api_key_quota(
    payload: QuotaResetRequest = Body(...),
    token: str = Depends(verify_admin_api_key),
):
    """手动重置单个 API Key 的一条统一配额状态。"""
    app = get_app()
    api_key = (payload.api_key or '').strip()
    status_key = (payload.status_key or '').strip()
    if not api_key or not status_key:
        raise HTTPException(status_code=400, detail="api_key and status_key are required")

    quota_registry = getattr(app.state, 'quota_registry', None)
    if not quota_registry or not quota_registry.has_quota(api_key):
        raise HTTPException(status_code=404, detail="Quota counter not found for this API key")

    try:
        reset_result = quota_registry.reset_key_status(api_key, status_key)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except KeyError:
        raise HTTPException(status_code=404, detail="Quota counter not found for this API key")

    return JSONResponse(content={
        "success": True,
        "reset": reset_result,
        "quota_state": quota_registry.get_key_status(api_key),
    })


@router.post("/v1/add_credits", dependencies=[Depends(rate_limit_dependency)])
async def add_credits_to_api_key(
    request: Request,
    paid_key: str = Query(..., description="The API key to add credits to"),
    amount: float = Query(..., description="The amount of credits to add. Must be positive.", gt=0),
    token: str = Depends(verify_admin_api_key),
):
    """为指定的 API key 添加额度。"""
    from core import stats as core_stats_mod
    from routes.admin import persist_config

    app = get_app()
    if paid_key not in app.state.paid_api_keys_states:
        raise HTTPException(status_code=404, detail="API key not found in paid API keys states")
    key_index = resolve_api_key_index(app, paid_key)
    if key_index is None:
        key_index = app.state.api_list.index(paid_key)
    candidate = deepcopy(app.state.config)
    raw = raw_key_config(candidate['api_keys'][key_index])
    prefs = raw.setdefault('preferences', {})
    prefs['credits'] = app.state.paid_api_keys_states[paid_key]['credits'] + float(amount)
    if not prefs.get('created_at'):
        prefs['created_at'] = app.state.paid_api_keys_states[paid_key].get('created_at') or datetime.now(timezone.utc)
    candidate['api_keys'][key_index] = raw
    await persist_config(app, sections_to_verify=['api_keys'], candidate_config=candidate)
    await core_stats_mod.update_paid_api_keys_states(app, paid_key)
    state = app.state.paid_api_keys_states[paid_key]
    return JSONResponse(content={
        'message': 'Credits updated',
        'paid_key': paid_key,
        'new_credits': state['credits'],
        'enabled': state['enabled'],
    })


# ── 内存级 provider 活跃度缓存 ──
_provider_last_seen: dict[str, float] = {}
_activity_warmed = False


def record_provider_activity(provider: str):
    """每次请求经过时调用，O(1) 写入内存。"""
    if provider:
        _provider_last_seen[provider] = _time.time()


async def warm_provider_activity():
    """启动时从 DB 预热缓存（后台执行，不阻塞启动）。"""
    global _activity_warmed
    try:
        if DISABLE_DATABASE or (DB_TYPE or "sqlite").lower() == "d1":
            _activity_warmed = True
            return
        async with async_session_scope() as session:
            stmt = select(
                RequestStat.provider,
                func.max(RequestStat.timestamp).label("last_active"),
            ).group_by(RequestStat.provider)
            result = await session.execute(stmt)
            for row in result.fetchall():
                provider, last_active = row[0], row[1]
                if provider and last_active and provider not in _provider_last_seen:
                    ts = last_active.timestamp() if hasattr(last_active, 'timestamp') else _time.time()
                    _provider_last_seen[provider] = ts
        _activity_warmed = True
        logging.getLogger(__name__).info(f"[provider_activity] Warmed cache from DB: {len(_provider_last_seen)} providers")
    except Exception as e:
        _activity_warmed = True
        logging.getLogger(__name__).warning(f"[provider_activity] Warm failed: {e}")


@router.get("/v1/stats/provider_activity", dependencies=[Depends(rate_limit_dependency)])
async def provider_activity(token: str = Depends(verify_admin_api_key)):
    """返回每个 provider 的最后活跃时间（从内存缓存读取）。"""
    return JSONResponse(content={"activity": _provider_last_seen, "warmed": _activity_warmed})


@router.post("/v1/stats/resolve_prices", dependencies=[Depends(rate_limit_dependency)])
async def resolve_prices(request: Request, token: str = Depends(verify_admin_api_key)):
    """批量查询模型价格。"""
    from core.stats import get_current_model_prices
    app = get_app()
    body = await request.json()
    models = body.get("models", [])

    prices = {}
    for item in models:
        if isinstance(item, str):
            model_name = item
            provider_name = None
        elif isinstance(item, dict):
            model_name = item.get("model", "")
            provider_name = item.get("provider")
        else:
            continue
        if not model_name or model_name in prices:
            continue
        prompt_price, completion_price, _ = get_current_model_prices(
            app, model_name, provider_name=provider_name
        )
        prices[model_name] = {"prompt": prompt_price, "completion": completion_price}

    return JSONResponse(content={"prices": prices})
