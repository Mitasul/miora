"""
Channels 管理路由
"""

import asyncio
from time import time
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException
from fastapi.responses import JSONResponse

from core.channels import get_channel, list_channels
from core.env import env_bool
from core.log_config import logger
from core.utils import scrub_sensitive_error_text
from routes.channels_helpers import (
    TEST_PROVIDER_RUNTIME_FIELDS,
    _aggregate_oauth_balance_results,
    _append_quota_snapshot_fields,
    _build_test_provider,
    _build_test_request,
    _clean_test_provider_snapshot,
    _coerce_oauth_percent,
    _collect_key_candidates,
    _extract_test_result,
    _get_test_model_name,
    _get_test_timeout,
    _get_upstream_model_hint,
    _is_virtual_route_test,
    _normalize_key_item,
    _normalize_oauth_balance_key_ids,
    _oauth_quota_to_balance_result,
    _query_oauth_channel_balance,
    _read_test_response_preview,
    _resolve_virtual_test,
    _select_test_api_key,
    _strip_gateway_prefix,
)
from routes.deps import get_app, rate_limit_dependency, verify_admin_api_key
from utils import safe_get

router = APIRouter()
is_debug = env_bool("DEBUG", False)


@router.get("/v1/playground/keys", dependencies=[Depends(rate_limit_dependency)])
async def get_playground_keys(token: str = Depends(verify_admin_api_key)):
    """返回 Playground 可切换的全局用户 API Key 列表。"""
    app = get_app()
    config = getattr(app.state, "config", None) or {}
    api_keys = config.get("api_keys") or []

    keys = []
    for index, item in enumerate(api_keys):
        if not isinstance(item, dict):
            continue
        api = str(item.get("api", "")).strip()
        if not api:
            continue
        name = item.get("name") or None
        masked = f"{api[:3]}...{api[-4:]}" if len(api) > 7 else "***"
        keys.append({
            "index": index,
            "name": name,
            "masked_key": masked,
            "api": api,
        })
    return JSONResponse(content={"keys": keys})


@router.get("/v1/channels", dependencies=[Depends(rate_limit_dependency)])
async def get_channels(token: str = Depends(verify_admin_api_key)):
    """
    获取所有已注册的渠道类型列表。
    返回每个渠道的 id, type_name, default_base_url, auth_header, description, has_models_adapter。
    """
    channels = list_channels()
    channel_list = [ch.to_dict() for ch in channels]
    return JSONResponse(content={"channels": channel_list})


@router.get("/v1/channels/key_status", dependencies=[Depends(rate_limit_dependency)])
async def get_key_status(token: str = Depends(verify_admin_api_key)):
    """获取所有渠道的运行时 Key 自动禁用状态。仅反映内存中的实时状态，不修改任何配置。"""
    from core.utils import provider_api_circular_list
    from time import time as _time

    now = _time()
    result = {}
    for provider_name, circular_list in provider_api_circular_list.items():
        auto_disabled = await circular_list.get_auto_disabled_keys()
        cooling = []
        for item in circular_list.items:
            if item not in circular_list.auto_disabled_info and now < circular_list.cooling_until.get(item, 0):
                until = circular_list.cooling_until[item]
                remaining = -1 if until == float("inf") else int(until - now)
                cooling.append({"key": item, "remaining_seconds": remaining})
        if auto_disabled or cooling:
            result[provider_name] = {
                "auto_disabled": auto_disabled,
                "cooling": cooling,
            }
    return JSONResponse(content=result)


@router.post("/v1/channels/key_status/re_enable", dependencies=[Depends(rate_limit_dependency)])
async def re_enable_key(token: str = Depends(verify_admin_api_key), body: dict = Body(...)):
    """手动恢复被运行时自动禁用的 Key。"""
    from core.utils import provider_api_circular_list

    provider_name = body.get("provider")
    key = body.get("key")
    if not provider_name or not key:
        return JSONResponse(status_code=400, content={"error": "Missing provider or key"})

    circular_list = provider_api_circular_list.get(provider_name)
    if not circular_list:
        return JSONResponse(status_code=404, content={"error": f"Provider '{provider_name}' not found"})

    await circular_list.clear_auto_disabled(key)
    return JSONResponse(content={"status": "re_enabled", "provider": provider_name})


@router.post("/v1/channels/fetch_models", dependencies=[Depends(rate_limit_dependency)])
async def fetch_channel_models(
    token: str = Depends(verify_admin_api_key),
    provider_config: dict = Body(..., description="Provider configuration including engine, base_url, api_key, etc."),
):
    """根据渠道配置获取可用的模型列表。"""
    app = get_app()

    engine = provider_config.get("engine") or provider_config.get("type") or "openai"

    channel = get_channel(engine)
    if not channel:
        raise HTTPException(status_code=404, detail=f"Channel type '{engine}' not found")

    if not channel.models_adapter:
        raise HTTPException(status_code=400, detail=f"Channel '{engine}' does not support fetching models")

    config_base_url = provider_config.get("base_url", "")
    provider = {
        "base_url": config_base_url if config_base_url else (channel.default_base_url or ""),
        "api": provider_config.get("api_key") or provider_config.get("api") or "",
        "project_id": provider_config.get("project_id", ""),
        "client_email": provider_config.get("client_email", ""),
        "private_key": provider_config.get("private_key", ""),
        "aws_access_key": provider_config.get("aws_access_key", ""),
        "aws_secret_key": provider_config.get("aws_secret_key", ""),
        "cf_account_id": provider_config.get("cf_account_id", ""),
        "preferences": provider_config.get("preferences", {}),
    }

    proxy = (
        safe_get(provider_config, "preferences", "proxy")
        or provider_config.get("proxy")
        or safe_get(app.state.config, "preferences", "proxy")
    )

    base_url = provider.get("base_url", "")
    if base_url and not base_url.startswith(("http://", "https://")):
        provider["base_url"] = f"https://{base_url}"
        logger.info(f"Auto-prefixed base_url: {provider['base_url']}")

    if channel.is_oauth and hasattr(app.state, "oauth_manager"):
        _om = app.state.oauth_manager
        _state = getattr(_om, "_state", {})
        _resolved_token = None
        for _key_id in _collect_key_candidates(provider.get("api")):
            if _key_id.startswith("!"):
                continue
            for _ch_id in list(_state.keys()) if isinstance(_state, dict) else []:
                _resolved = await _om.resolve(_ch_id, _key_id)
                if _resolved:
                    _resolved_token = _resolved
                    break
            if _resolved_token:
                provider["api"] = _resolved_token
                break

    try:
        from core.http import proxy_context

        with proxy_context(proxy):
            async with app.state.client_manager.get_client(provider["base_url"], proxy) as client:
                intercepted_client = None
                try:
                    enabled_plugins = safe_get(provider, "preferences", "enabled_plugins", default=None)
                    custom_headers = safe_get(provider, "preferences", "headers", default=None)
                    if enabled_plugins or custom_headers:
                        from core.plugins.interceptors import InterceptedClient

                        intercepted_client = InterceptedClient(client, engine, provider, enabled_plugins)
                        client = intercepted_client

                    models = await asyncio.wait_for(
                        channel.models_adapter(client, provider),
                        timeout=30.0,
                    )
                    return JSONResponse(content={"models": models})
                finally:
                    if intercepted_client is not None:
                        intercepted_client.close()
    except Exception as e:
        upstream_status = None
        upstream_message: Optional[str] = None

        response = getattr(e, "response", None)
        if response is not None:
            try:
                upstream_status = response.status_code
            except Exception:
                upstream_status = None

            try:
                data = response.json()
                if isinstance(data, dict):
                    raw_msg = data.get("error") or data.get("message") or data.get("detail")
                    upstream_message = str(raw_msg) if raw_msg is not None else None
                else:
                    upstream_message = str(data)
            except Exception:
                try:
                    upstream_message = response.text
                except Exception:
                    upstream_message = None

        if not upstream_message:
            upstream_message = str(e).split("For more information")[0].strip()

        safe_upstream_message = scrub_sensitive_error_text(str(upstream_message))[:500]
        logger.error(
            f"Failed to fetch models for channel '{engine}': "
            f"status={upstream_status}, error={safe_upstream_message}"
        )
        if is_debug:
            import traceback

            traceback.print_exc()

        status_code = upstream_status or 502
        raise HTTPException(
            status_code=status_code,
            detail=f"上游接口返回错误 ({status_code}): {safe_upstream_message}",
        )


@router.post("/v1/channels/test", dependencies=[Depends(rate_limit_dependency)])
async def test_channel(
    token: str = Depends(verify_admin_api_key),
    test_config: dict = Body(..., description="Test configuration including provider snapshot and model to test"),
):
    """测试特定渠道的连接，复用正式 request_model 链路。"""
    app = get_app()
    timeout = _get_test_timeout(test_config)
    virtual_route_test = _is_virtual_route_test(test_config)

    selected_api_key = None
    if virtual_route_test:
        override_providers = _resolve_virtual_test(test_config, app)
    else:
        provider, selected_api_key = _build_test_provider(test_config)
        override_providers = [provider]

    test_request = _build_test_request(test_config)

    from routes.deps import get_model_handler

    model_handler = get_model_handler()
    if not model_handler:
        raise HTTPException(status_code=500, detail="Model handler not initialized")

    start_time = time()

    try:
        bg_tasks = BackgroundTasks()

        response = await model_handler.request_model(
            request_data=test_request,
            api_index=0,
            background_tasks=bg_tasks,
            override_providers=override_providers,
            force_api_key=selected_api_key,
            override_auto_retry=virtual_route_test,
            override_timeout=timeout,
        )

        return JSONResponse(content=await _extract_test_result(response, start_time))

    except HTTPException as he:
        latency_ms = int((time() - start_time) * 1000)
        raw_err = str(he.detail) if not isinstance(he.detail, dict) else (he.detail.get("message") or str(he.detail))
        return JSONResponse(
            status_code=200,
            content={
                "success": False,
                "latency_ms": latency_ms,
                "message": "测试失败",
                "error": scrub_sensitive_error_text(str(raw_err)),
                "upstream_status_code": he.status_code,
                "auth_failed": he.status_code in (401, 403),
            },
        )
    except Exception as e:
        latency_ms = int((time() - start_time) * 1000) if time() - start_time > 0 else None
        error_message = scrub_sensitive_error_text(str(e))

        logger.error(f"Channel test failed: {error_message}")
        if is_debug:
            import traceback

            traceback.print_exc()

        return JSONResponse(
            status_code=200,
            content={
                "success": False,
                "latency_ms": latency_ms,
                "message": "测试失败",
                "error": error_message,
                "upstream_status_code": None,
                "auth_failed": False,
            },
        )


@router.post("/v1/channels/models_by_groups", dependencies=[Depends(rate_limit_dependency)])
async def get_models_by_groups(
    token: str = Depends(verify_admin_api_key),
    request_body: dict = Body(..., description="Request body containing groups array"),
):
    """根据分组获取可用的模型列表。"""
    from core.utils import get_model_dict

    app = get_app()
    config = app.state.config
    providers = config.get("providers", [])

    requested_groups = request_body.get("groups", [])
    if isinstance(requested_groups, str):
        requested_groups = [requested_groups]
    if not requested_groups:
        requested_groups = ["default"]

    allowed_groups = set(requested_groups)

    all_models = []
    unique_models = set()

    for provider in providers:
        if provider.get("enabled") is False:
            continue

        p_groups = provider.get("groups") or ["default"]
        if isinstance(p_groups, str):
            p_groups = [p_groups] if p_groups else ["default"]
        if not isinstance(p_groups, list) or not p_groups:
            p_groups = ["default"]

        if allowed_groups.isdisjoint(p_groups):
            continue

        model_dict = provider.get("_model_dict_cache") or get_model_dict(provider)
        redirected_upstreams = {v for k, v in model_dict.items() if v != k}
        prefix = provider.get("model_prefix", "").strip()

        for alias in model_dict.keys():
            if alias in redirected_upstreams:
                continue
            if prefix and not alias.startswith(prefix):
                continue
            if alias not in unique_models:
                unique_models.add(alias)
                all_models.append({
                    "id": alias,
                    "object": "model",
                    "created": 1720524448858,
                    "owned_by": "Miora",
                })

    all_models.sort(key=lambda x: x["id"])
    return JSONResponse(content={"models": all_models})


@router.post("/v1/channels/balance", dependencies=[Depends(rate_limit_dependency)])
async def query_channel_balance(
    token: str = Depends(verify_admin_api_key),
    provider_config: dict = Body(..., description="Provider configuration for balance query"),
):
    """查询渠道余额（自动分流 OAuth 账号额度与常规余额模板）。"""
    app = get_app()

    engine = provider_config.get("engine") or provider_config.get("type") or "openai"

    provider = {
        "provider": provider_config.get("provider") or provider_config.get("name") or "",
        "base_url": provider_config.get("base_url", ""),
        "api": provider_config.get("api_key") or provider_config.get("api") or "",
        "engine": engine,
        "preferences": provider_config.get("preferences", {}),
        "project_id": provider_config.get("project_id", ""),
        "client_email": provider_config.get("client_email", ""),
        "private_key": provider_config.get("private_key", ""),
        "aws_access_key": provider_config.get("aws_access_key", ""),
        "aws_secret_key": provider_config.get("aws_secret_key", ""),
    }

    channel = get_channel(engine)
    if channel and getattr(channel, "is_oauth", False):
        result = await _query_oauth_channel_balance(app, provider)
        from core.plugins.interceptors import apply_balance_enrichers

        enabled_plugins = safe_get(provider_config, "preferences", "enabled_plugins", default=None)
        result = await apply_balance_enrichers(result, engine, provider, enabled_plugins)
        return JSONResponse(content=_append_quota_snapshot_fields(result))

    from core.balance import build_balance_config, query_provider_balance

    balance_cfg = build_balance_config(provider)
    if not balance_cfg:
        enabled_plugins = safe_get(provider_config, "preferences", "enabled_plugins", default=None)
        if enabled_plugins:
            from core.plugins.interceptors import apply_balance_enrichers

            fallback = {"supported": True, "value_type": "amount", "raw": None, "error": None}
            fallback = await apply_balance_enrichers(fallback, engine, provider, enabled_plugins)
            if any(k not in ("supported", "value_type", "raw", "error") for k in fallback):
                return JSONResponse(content=_append_quota_snapshot_fields(fallback))
            return JSONResponse(content=_append_quota_snapshot_fields({
                "supported": True,
                "error": "尚未采集到数据，请先通过该渠道发送一次请求",
            }))
        return JSONResponse(content=_append_quota_snapshot_fields({
            "supported": False,
            "error": "该渠道未配置余额查询（preferences.balance）",
        }))

    base_url = provider.get("base_url", "")
    if base_url and not base_url.startswith(("http://", "https://")):
        provider["base_url"] = f"https://{base_url}"

    proxy = (
        safe_get(provider_config, "preferences", "proxy")
        or provider_config.get("proxy")
        or safe_get(app.state.config, "preferences", "proxy")
    )

    try:
        from core.http import proxy_context

        with proxy_context(proxy):
            target_url = provider.get("base_url") or "https://localhost"
            async with app.state.client_manager.get_client(target_url, proxy) as client:
                intercepted_client = None
                try:
                    enabled_plugins = safe_get(provider, "preferences", "enabled_plugins", default=None)
                    if enabled_plugins:
                        from core.plugins.interceptors import InterceptedClient

                        intercepted_client = InterceptedClient(client, engine, provider, enabled_plugins)
                        client = intercepted_client

                    result = await query_provider_balance(client, provider)
                    from core.plugins.interceptors import apply_balance_enrichers

                    result = await apply_balance_enrichers(result, engine, provider, enabled_plugins)
                    return JSONResponse(content=_append_quota_snapshot_fields(result))
                finally:
                    if intercepted_client is not None:
                        intercepted_client.close()

    except Exception as e:
        safe_err = scrub_sensitive_error_text(str(e))
        logger.error(f"Balance query error: {safe_err}")
        return JSONResponse(
            status_code=200,
            content=_append_quota_snapshot_fields({
                "supported": True,
                "error": f"查询失败: {safe_err}"[:500],
                "raw": None,
            }),
        )


@router.get("/v1/channels/balance_templates", dependencies=[Depends(rate_limit_dependency)])
async def get_balance_templates(token: str = Depends(verify_admin_api_key)):
    """获取所有预置的余额查询模板列表，供前端展示选择。"""
    from core.balance import list_balance_templates

    return JSONResponse(content={"templates": list_balance_templates()})
