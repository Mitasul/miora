"""
用量分析（usage_analysis）、模型趋势（model_trend）、Token 汇总与渠道 Key 排名路由处理模块。

通过 routes.stats 门面访问运行时状态，保持单元测试对 routes.stats 属性的 monkeypatch 兼容。
"""

from datetime import datetime, timedelta, timezone
import sys
from typing import Literal, Optional

from fastapi import Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import desc, func, select

from core.d1_client import format_d1_datetime
from core.stats import get_usage_data, key_history_filter, key_history_sql
from db import RequestStat
from routes.deps import verify_admin_api_key, verify_api_key
from routes.logs import parse_datetime_input
from routes.stats_models import (
    ChannelKeyRanking,
    ChannelKeyRankingsResponse,
    QueryDetails,
    TokenUsageEntry,
    TokenUsageResponse,
    _key_analytics_cost_sql,
    _key_analytics_sa_cost_expr,
    _safe_float,
)
from utils import query_channel_key_stats, safe_get


def _facade():
    return sys.modules["routes.stats"]


async def get_usage_analysis(
    request: Request,
    token: str = Depends(verify_admin_api_key),
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    hours: Optional[int] = Query(default=24, ge=1, le=8760, description="Lookback hours (used when start/end not provided)"),
    provider: Optional[str] = Query(default=None, description="Provider filter, comma-separated for multiple"),
    model: Optional[str] = Query(default=None, description="Model filter, comma-separated for multiple"),
    api_key_id: Optional[str] = None,
    key_scope: Literal['direct', 'branch'] = 'direct',
):
    """按渠道和模型分组的用量分析，返回请求次数、Token 消耗量、历史记录费用及当前报价估算费用。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        return JSONResponse(content={"data": []})

    now = datetime.now(timezone.utc)
    start_dt = None
    end_dt = None

    provider_list = [p.strip() for p in provider.split(',') if p.strip()] if provider else []
    model_list = [m.strip() for m in model.split(',') if m.strip()] if model else []
    legacy_api_key = None
    if api_key_id is not None:
        selected_key = next(
            (key for key in request.app.state.config.get('api_keys', []) if key.get('id') == api_key_id),
            None,
        )
        if selected_key is None:
            raise HTTPException(status_code=404, detail='API Key not found')
        legacy_api_key = selected_key['api']

    if start_datetime or end_datetime:
        try:
            if start_datetime:
                start_dt = parse_datetime_input(start_datetime)
            if end_datetime:
                end_dt = parse_datetime_input(end_datetime)
            if start_dt and end_dt and end_dt < start_dt:
                raise HTTPException(status_code=400, detail="end_datetime cannot be before start_datetime.")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    else:
        start_dt = now - timedelta(hours=hours or 24)
        end_dt = now

    start_detail = start_dt.isoformat(timespec='seconds') if start_dt else None
    end_detail = end_dt.isoformat(timespec='seconds') if end_dt else None

    if (facade.DB_TYPE or "sqlite").lower() == "d1":
        from db import d1_client
        if d1_client is None:
            return JSONResponse(content={"data": []})

        sql = (
            "SELECT provider, model, COUNT(*) AS request_count, "
            "COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens, "
            "COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens, "
            "COALESCE(SUM(total_tokens), 0) AS total_tokens, "
            f"COALESCE(SUM({_key_analytics_cost_sql()}), 0.0) AS recorded_cost "
            "FROM request_stats WHERE 1=1"
        )
        params: list = []
        if api_key_id is not None:
            key_sql, key_params = key_history_sql(api_key_id, legacy_api_key, branch=key_scope == 'branch')
            sql += ' AND ' + key_sql
            params.extend(key_params)
        if start_dt:
            sql += " AND timestamp >= ?"
            params.append(start_dt)
        if end_dt:
            sql += " AND timestamp <= ?"
            params.append(end_dt)
        if provider_list:
            if len(provider_list) == 1:
                sql += " AND provider = ?"
                params.append(provider_list[0])
            else:
                placeholders = ','.join(['?'] * len(provider_list))
                sql += f" AND provider IN ({placeholders})"
                params.extend(provider_list)
        if model_list:
            if len(model_list) == 1:
                sql += " AND model = ?"
                params.append(model_list[0])
            else:
                placeholders = ','.join(['?'] * len(model_list))
                sql += f" AND model IN ({placeholders})"
                params.extend(model_list)
        sql += " AND provider IS NOT NULL AND provider != ''"
        sql += " AND model IS NOT NULL AND model != ''"
        sql += " GROUP BY provider, model ORDER BY request_count DESC"

        rows = await d1_client.query_all(sql, params)
        data = [
            {
                "provider": row.get("provider", ""),
                "model": row.get("model", ""),
                "request_count": int(row.get("request_count") or 0),
                "total_prompt_tokens": int(row.get("total_prompt_tokens") or 0),
                "total_completion_tokens": int(row.get("total_completion_tokens") or 0),
                "total_tokens": int(row.get("total_tokens") or 0),
                "recorded_cost": _safe_float(row.get("recorded_cost")),
            }
            for row in rows
        ]
    else:
        async with facade.async_session_scope() as session:
            query = select(
                RequestStat.provider,
                RequestStat.model,
                func.count().label('request_count'),
                func.coalesce(func.sum(RequestStat.prompt_tokens), 0).label('total_prompt_tokens'),
                func.coalesce(func.sum(RequestStat.completion_tokens), 0).label('total_completion_tokens'),
                func.coalesce(func.sum(RequestStat.total_tokens), 0).label('total_tokens'),
                func.coalesce(func.sum(_key_analytics_sa_cost_expr()), 0.0).label('recorded_cost'),
            )
            if api_key_id is not None:
                query = query.where(key_history_filter(api_key_id, legacy_api_key, branch=key_scope == 'branch'))
            if start_dt:
                query = query.where(RequestStat.timestamp >= start_dt)
            if end_dt:
                query = query.where(RequestStat.timestamp <= end_dt)
            if provider_list:
                if len(provider_list) == 1:
                    query = query.where(RequestStat.provider == provider_list[0])
                else:
                    query = query.where(RequestStat.provider.in_(provider_list))
            if model_list:
                if len(model_list) == 1:
                    query = query.where(RequestStat.model == model_list[0])
                else:
                    query = query.where(RequestStat.model.in_(model_list))
            query = query.where(
                RequestStat.provider.isnot(None),
                RequestStat.provider != '',
                RequestStat.model.isnot(None),
                RequestStat.model != '',
            )
            query = query.group_by(RequestStat.provider, RequestStat.model)
            query = query.order_by(desc('request_count'))

            result = await session.execute(query)
            data = [
                {
                    "provider": row.provider,
                    "model": row.model,
                    "request_count": int(row.request_count or 0),
                    "total_prompt_tokens": int(row.total_prompt_tokens or 0),
                    "total_completion_tokens": int(row.total_completion_tokens or 0),
                    "total_tokens": int(row.total_tokens or 0),
                    "recorded_cost": _safe_float(row.recorded_cost),
                }
                for row in result.fetchall()
            ]

    from core import stats as core_stats_mod
    app = facade.get_app()
    for entry in data:
        prompt_price, completion_price, _ = core_stats_mod.get_current_model_prices(
            app, entry["model"], provider_name=entry["provider"]
        )
        entry["total_cost"] = (
            entry["total_prompt_tokens"] * prompt_price
            + entry["total_completion_tokens"] * completion_price
        ) / 1_000_000

    return JSONResponse(content={
        "data": data,
        "start_datetime": start_detail,
        "end_datetime": end_detail,
        "provider_filter": provider or "all",
        "model_filter": model or "all",
        "api_key_id": api_key_id,
        "key_scope": key_scope,
    })


async def get_model_trend(
    request: Request,
    token: str = Depends(verify_admin_api_key),
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    hours: Optional[int] = Query(default=24, ge=1, le=8760),
    provider: Optional[str] = None,
    model: Optional[str] = None,
    granularity: Optional[str] = Query(default=None, pattern='^(hour|day)$'),
):
    """获取筛选模型的时间趋势数据，用于折线图展示。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        return JSONResponse(content={"data": []})

    now = datetime.now(timezone.utc)
    start_dt = parse_datetime_input(start_datetime) if start_datetime else (now - timedelta(hours=hours or 24))
    end_dt = parse_datetime_input(end_datetime) if end_datetime else now

    provider_list = [p.strip() for p in provider.split(',') if p.strip()] if provider else []
    model_list = [m.strip() for m in model.split(',') if m.strip()] if model else []

    if not granularity:
        span_hours = (end_dt - start_dt).total_seconds() / 3600
        granularity = 'day' if span_hours > 48 else 'hour'

    db_type = (facade.DB_TYPE or "sqlite").lower()
    if db_type == "d1":
        from db import d1_client
        time_group = "strftime('%Y-%m-%d', timestamp)" if granularity == 'day' else "strftime('%Y-%m-%d %H:00:00', timestamp)"
        sql = f"""
            SELECT {time_group} AS hour, model, COUNT(*) AS count,
            SUM(COALESCE(total_tokens, 0)) AS tokens,
            SUM(COALESCE(prompt_tokens, 0)) AS prompt_tokens,
            SUM(COALESCE(completion_tokens, 0)) AS completion_tokens,
            SUM(COALESCE(cached_tokens, 0)) AS cached_tokens
            FROM request_stats WHERE timestamp >= ? AND timestamp <= ?
        """
        params = [format_d1_datetime(start_dt), format_d1_datetime(end_dt)]
        if provider_list:
            sql += f" AND provider IN ({','.join(['?'] * len(provider_list))})"
            params.extend(provider_list)
        if model_list:
            sql += f" AND model IN ({','.join(['?'] * len(model_list))})"
            params.extend(model_list)
        sql += " AND model IS NOT NULL AND model != ''"
        sql += " GROUP BY hour, model ORDER BY hour ASC"
        data = await d1_client.query_all(sql, params)
    else:
        async with facade.async_session_scope() as session:
            if db_type == "postgres":
                time_group = func.date_trunc(granularity, RequestStat.timestamp)
            elif db_type == "mysql":
                fmt = '%Y-%m-%d' if granularity == 'day' else '%Y-%m-%d %H:00:00'
                time_group = func.date_format(RequestStat.timestamp, fmt)
            else:
                fmt = '%Y-%m-%d' if granularity == 'day' else '%Y-%m-%d %H:00:00'
                time_group = func.strftime(fmt, RequestStat.timestamp)

            query = select(
                time_group.label('hour'),
                RequestStat.model,
                func.count().label('count'),
                func.sum(func.coalesce(RequestStat.total_tokens, 0)).label('tokens'),
                func.sum(func.coalesce(RequestStat.prompt_tokens, 0)).label('prompt_tokens'),
                func.sum(func.coalesce(RequestStat.completion_tokens, 0)).label('completion_tokens'),
                func.sum(func.coalesce(RequestStat.cached_tokens, 0)).label('cached_tokens'),
            ).where(RequestStat.timestamp >= start_dt, RequestStat.timestamp <= end_dt)

            if provider_list:
                query = query.where(RequestStat.provider.in_(provider_list))
            if model_list:
                query = query.where(RequestStat.model.in_(model_list))
            query = query.where(RequestStat.model.isnot(None), RequestStat.model != '')
            query = query.group_by(time_group, RequestStat.model).order_by(time_group)

            result = await session.execute(query)
            data = [
                {
                    "hour": str(row.hour),
                    "model": row.model,
                    "count": int(row.count),
                    "tokens": int(row.tokens or 0),
                    "prompt_tokens": int(row.prompt_tokens or 0),
                    "completion_tokens": int(row.completion_tokens or 0),
                    "cached_tokens": int(row.cached_tokens or 0),
                }
                for row in result.fetchall()
            ]

    chart_dict: dict = {}
    tokens_chart_dict: dict = {}
    token_breakdown: dict = {}
    models_seen = set()
    for item in data:
        h = item['hour']
        m = item['model']
        models_seen.add(m)
        if h not in chart_dict:
            chart_dict[h] = {"hour": h}
            tokens_chart_dict[h] = {"hour": h}
            token_breakdown[h] = {"hour": h, "prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0}
        chart_dict[h][m] = item['count']
        tokens_chart_dict[h][m] = item.get('tokens') or 0
        token_breakdown[h]["prompt_tokens"] += item.get("prompt_tokens") or 0
        token_breakdown[h]["completion_tokens"] += item.get("completion_tokens") or 0
        token_breakdown[h]["cached_tokens"] += item.get("cached_tokens") or 0

    return JSONResponse(content={
        "data": sorted(chart_dict.values(), key=lambda x: x['hour']),
        "tokens_data": sorted(tokens_chart_dict.values(), key=lambda x: x['hour']),
        "token_breakdown": sorted(token_breakdown.values(), key=lambda x: x['hour']),
        "models": sorted(models_seen),
        "granularity": granularity,
        "start_datetime": start_dt.isoformat(),
        "end_datetime": end_dt.isoformat(),
    })


async def get_token_usage(
    request: Request,
    api_key_param: Optional[str] = None,
    model: Optional[str] = None,
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    last_n_days: Optional[int] = None,
    api_index: tuple = Depends(verify_api_key),
):
    """获取聚合的 token 使用统计，按 API key 和模型分组。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        raise HTTPException(status_code=503, detail="Database is disabled.")

    app = facade.get_app()
    requesting_token = safe_get(app.state.config, 'api_keys', api_index, "api", default="")
    is_admin = bool(hasattr(app.state, "admin_api_key") and requesting_token in app.state.admin_api_key)

    filter_api_key = None
    api_key_filter_detail = "all"
    if is_admin:
        if api_key_param:
            filter_api_key = api_key_param
            api_key_filter_detail = api_key_param
    else:
        filter_api_key = requesting_token
        api_key_filter_detail = "self"

    end_dt_obj = None
    start_dt_obj = None
    start_datetime_detail = None
    end_datetime_detail = None
    now = datetime.now(timezone.utc)

    if last_n_days is not None:
        if start_datetime or end_datetime:
            raise HTTPException(status_code=400, detail="Cannot use last_n_days with start_datetime or end_datetime.")
        if last_n_days <= 0:
            raise HTTPException(status_code=400, detail="last_n_days must be positive.")
        start_dt_obj = now - timedelta(days=last_n_days)
        end_dt_obj = now
        start_datetime_detail = start_dt_obj.isoformat(timespec='seconds')
        end_datetime_detail = end_dt_obj.isoformat(timespec='seconds')
    elif start_datetime or end_datetime:
        try:
            if start_datetime:
                start_dt_obj = parse_datetime_input(start_datetime)
                start_datetime_detail = start_dt_obj.isoformat(timespec='seconds')
            if end_datetime:
                end_dt_obj = parse_datetime_input(end_datetime)
                end_datetime_detail = end_dt_obj.isoformat(timespec='seconds')
            if start_dt_obj and end_dt_obj and end_dt_obj < start_dt_obj:
                raise HTTPException(status_code=400, detail="end_datetime cannot be before start_datetime.")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    else:
        start_dt_obj = now - timedelta(days=30)
        end_dt_obj = now
        start_datetime_detail = start_dt_obj.isoformat(timespec='seconds')
        end_datetime_detail = end_dt_obj.isoformat(timespec='seconds')

    usage_data = await get_usage_data(
        filter_api_key=filter_api_key,
        filter_model=model,
        start_dt_obj=start_dt_obj,
        end_dt_obj=end_dt_obj,
    )

    if filter_api_key:
        from core.stats import update_paid_api_keys_states
        credits, total_cost = await update_paid_api_keys_states(app, filter_api_key)
    else:
        credits, total_cost = None, None

    query_details = QueryDetails(
        start_datetime=start_datetime_detail,
        end_datetime=end_datetime_detail,
        api_key_filter=api_key_filter_detail,
        model_filter=model if model else "all",
        credits="$" + str(credits) if credits is not None else None,
        total_cost="$" + str(total_cost) if total_cost is not None else None,
        balance="$" + str(float(credits) - float(total_cost)) if credits and total_cost else None,
    )

    return TokenUsageResponse(
        usage=[TokenUsageEntry(**item) for item in usage_data],
        query_details=query_details,
    )


async def get_channel_key_rankings(
    request: Request,
    provider_name: str,
    start_datetime: Optional[str] = None,
    end_datetime: Optional[str] = None,
    last_n_days: Optional[int] = None,
    token: str = Depends(verify_admin_api_key),
):
    """获取特定渠道的 API key 成功率排名，可按时间范围过滤。"""
    facade = _facade()
    if facade.DISABLE_DATABASE:
        raise HTTPException(status_code=503, detail="Database is disabled.")

    end_dt_obj = None
    start_dt_obj = None
    start_datetime_detail = None
    end_datetime_detail = None
    now = datetime.now(timezone.utc)

    if last_n_days is not None:
        if start_datetime or end_datetime:
            raise HTTPException(status_code=400, detail="Cannot use last_n_days with start_datetime or end_datetime.")
        if last_n_days <= 0:
            raise HTTPException(status_code=400, detail="last_n_days must be positive.")
        start_dt_obj = now - timedelta(days=last_n_days)
        end_dt_obj = now
        start_datetime_detail = start_dt_obj.isoformat(timespec="seconds")
        end_datetime_detail = end_dt_obj.isoformat(timespec="seconds")
    elif start_datetime or end_datetime:
        try:
            if start_datetime:
                start_dt_obj = parse_datetime_input(start_datetime)
                start_datetime_detail = start_dt_obj.isoformat(timespec="seconds")
            if end_datetime:
                end_dt_obj = parse_datetime_input(end_datetime)
                end_datetime_detail = end_dt_obj.isoformat(timespec="seconds")
            if start_dt_obj and end_dt_obj and end_dt_obj < start_dt_obj:
                raise HTTPException(status_code=400, detail="end_datetime cannot be before start_datetime.")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    else:
        start_dt_obj = now - timedelta(days=1)
        end_dt_obj = now
        start_datetime_detail = start_dt_obj.isoformat(timespec="seconds")
        end_datetime_detail = end_dt_obj.isoformat(timespec="seconds")

    rankings_data = await query_channel_key_stats(
        provider_name=provider_name, start_dt=start_dt_obj, end_dt=end_dt_obj
    )
    query_details = QueryDetails(
        start_datetime=start_datetime_detail,
        end_datetime=end_datetime_detail,
        api_key_filter=provider_name,
    )
    return ChannelKeyRankingsResponse(
        rankings=[ChannelKeyRanking(**item) for item in rankings_data],
        query_details=query_details,
    )
