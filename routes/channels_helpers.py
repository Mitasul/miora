"""
Channels 管理路由辅助函数模块

承载渠道连通性测试构建、测试响应解析以及 OAuth 渠道额度聚合归一逻辑。
"""

import asyncio
import copy
import json
from time import time
from typing import Any, Dict, Optional

from fastapi import HTTPException

from core.channels import get_channel
from core.log_config import logger
from core.utils import scrub_sensitive_error_text


TEST_PROVIDER_RUNTIME_FIELDS = {
    "api",
    "api_keys",
    "sub_channels",
    "_is_sub_channel",
    "_parent_provider",
    "_model_dict_cache",
    "_virtual_route_provider",
    "_virtual_priority",
    "_virtual_route_test",
}


def _normalize_key_item(item: Any) -> Optional[str]:
    """把渠道测试收到的单个 Key 配置归一化为字符串。"""
    if isinstance(item, str):
        key = item.strip()
        return key or None
    if isinstance(item, dict):
        key = item.get("key")
        if isinstance(key, str) and key.strip():
            key = key.strip()
            if item.get("disabled") and not key.startswith("!"):
                key = f"!{key}"
            return key
        if len(item) == 1:
            raw_key = next(iter(item.keys()))
            key = str(raw_key).strip()
            return key or None
    return None


def _collect_key_candidates(raw_keys: Any) -> list[str]:
    """从字符串、dict 或列表形式的 Key 配置中收集候选 Key。"""
    if raw_keys is None:
        return []
    items = raw_keys if isinstance(raw_keys, list) else [raw_keys]
    results: list[str] = []
    for item in items:
        normalized = _normalize_key_item(item)
        if normalized:
            results.append(normalized)
    return results


def _get_test_model_name(test_config: Dict[str, Any]) -> str:
    """读取测试请求模型名，优先使用内部已解析模型名。"""
    for key in ("_resolved_test_model", "model", "model_alias", "upstream_model"):
        raw = test_config.get(key)
        if raw is not None:
            model = str(raw).strip()
            if model:
                return model
    raise HTTPException(status_code=400, detail="model 是必填项")


def _get_upstream_model_hint(test_config: Dict[str, Any]) -> Optional[str]:
    """读取前端传入的上游模型提示。"""
    upstream_model_hint = test_config.get("upstream_model")
    return str(upstream_model_hint).strip() if upstream_model_hint else None


def _get_test_timeout(test_config: Dict[str, Any]) -> int:
    """读取渠道测试超时时间。"""
    timeout = test_config.get("timeout", 30)
    try:
        return max(1, int(timeout))
    except Exception:
        return 30


def _is_virtual_route_test(test_config: Dict[str, Any]) -> bool:
    """判断当前请求是否为虚拟路由测试。"""
    provider_snapshot = test_config.get("provider_snapshot")
    return bool(
        test_config.get("virtual_route_test")
        or (isinstance(provider_snapshot, dict) and provider_snapshot.get("_virtual_route_test"))
    )


def _clean_test_provider_snapshot(provider_snapshot: Any) -> Dict[str, Any]:
    """深拷贝并清理测试用 provider snapshot。"""
    provider = copy.deepcopy(provider_snapshot) if isinstance(provider_snapshot, dict) else {}
    if not isinstance(provider, dict):
        return {}
    for field in TEST_PROVIDER_RUNTIME_FIELDS:
        provider.pop(field, None)
    return provider


def _select_test_api_key(test_config: Dict[str, Any], provider_snapshot: Any) -> Optional[str]:
    """选择本次单渠道测试使用的 API Key。"""
    explicit_api_key = test_config.get("api_key") or test_config.get("api")
    if isinstance(explicit_api_key, str) and explicit_api_key.strip():
        selected_api_key = explicit_api_key.strip()
        return selected_api_key[1:] if selected_api_key.startswith("!") else selected_api_key

    candidates: list[str] = []
    if not isinstance(explicit_api_key, str):
        candidates.extend(_collect_key_candidates(explicit_api_key))
    if isinstance(provider_snapshot, dict):
        candidates.extend(_collect_key_candidates(provider_snapshot.get("api")))
        candidates.extend(_collect_key_candidates(provider_snapshot.get("api_keys")))
    candidates.extend(_collect_key_candidates(test_config.get("api_keys")))

    for key in candidates:
        if not key.startswith("!"):
            return key
    if candidates:
        first = candidates[0]
        return first[1:] if first.startswith("!") else first
    return None


def _build_test_provider(test_config: Dict[str, Any]) -> tuple[Dict[str, Any], Optional[str]]:
    """从测试配置构建干净 provider 和选中的 Key。"""
    from core.utils import get_model_dict

    provider_snapshot = test_config.get("provider_snapshot")
    provider = _clean_test_provider_snapshot(provider_snapshot)
    selected_api_key = _select_test_api_key(test_config, provider_snapshot)

    engine = (
        test_config.get("engine")
        or provider.get("engine")
        or test_config.get("type")
        or "openai"
    )
    engine = str(engine).strip() if engine is not None else "openai"

    model = _get_test_model_name(test_config)
    upstream_model_hint = _get_upstream_model_hint(test_config)

    channel = get_channel(engine)
    if not channel:
        raise HTTPException(status_code=404, detail=f"Channel type '{engine}' not found")

    provider["provider"] = provider.get("provider") or f"test_{engine or 'channel'}"
    provider["engine"] = engine

    base_url = test_config.get("base_url") or provider.get("base_url", "")
    base_url = str(base_url).strip() if base_url else ""
    if not base_url:
        if channel.default_base_url:
            base_url = channel.default_base_url
            logger.info(f"Using default base_url for channel '{engine}': {base_url}")
        else:
            raise HTTPException(status_code=400, detail="base_url 是必填项（该渠道类型没有默认地址）")
    if not base_url.startswith(("http://", "https://")):
        base_url = f"https://{base_url}"
        logger.info(f"Auto-prefixed base_url: {base_url}")
    provider["base_url"] = base_url.rstrip("/")

    if selected_api_key:
        provider["api"] = selected_api_key

    provider_models = provider.get("model")
    if not isinstance(provider_models, list):
        fallback_models = provider.get("models")
        provider_models = copy.deepcopy(fallback_models) if isinstance(fallback_models, list) else []

    if not provider_models:
        if upstream_model_hint and upstream_model_hint != model:
            provider_models = [{upstream_model_hint: model}]
        else:
            provider_models = [model]

    provider["model"] = provider_models
    provider.pop("models", None)

    model_dict = get_model_dict(provider)
    prefix = str(provider.get("model_prefix") or "").strip()
    resolved_model = model

    if resolved_model not in model_dict:
        prefixed_model = f"{prefix}{model}" if prefix else None
        if prefixed_model and prefixed_model in model_dict:
            resolved_model = prefixed_model
        else:
            if upstream_model_hint and upstream_model_hint != model:
                provider["model"].append({upstream_model_hint: model})
            else:
                provider["model"].append(model)
            model_dict = get_model_dict(provider)
            if prefixed_model and prefixed_model in model_dict:
                resolved_model = prefixed_model

    provider["_model_dict_cache"] = model_dict
    test_config["_resolved_test_model"] = resolved_model

    if resolved_model not in model_dict:
        raise HTTPException(status_code=400, detail=f"model '{model}' 不在当前渠道模型配置中")

    return provider, selected_api_key


def _build_test_request(test_config: Dict[str, Any]):
    """从测试配置构建 RequestModel。"""
    from core.models import RequestModel

    model = _get_test_model_name(test_config)
    prompt = test_config.get("prompt") or "Hi"
    messages = [{"role": "user", "content": str(prompt)}]

    stream = bool(test_config.get("stream", False))

    max_tokens = test_config.get("max_tokens", 16)
    try:
        max_tokens = int(max_tokens) if max_tokens is not None else 16
    except Exception:
        max_tokens = 16

    temperature = test_config.get("temperature", 0.5)
    try:
        temperature = float(temperature) if temperature is not None else 0.5
    except Exception:
        temperature = 0.5

    return RequestModel(
        model=model,
        messages=messages,
        max_tokens=max_tokens,
        stream=stream,
        temperature=temperature,
    )


def _resolve_virtual_test(test_config: Dict[str, Any], app: Any) -> list[Dict[str, Any]]:
    """解析虚拟路由测试候选 provider。"""
    from core.virtual_routing import resolve_virtual_model

    model = _get_test_model_name(test_config)
    test_config["_resolved_test_model"] = model
    providers = resolve_virtual_model(model, app.state.config, 0, app)
    if providers is None:
        raise HTTPException(status_code=400, detail=f"model '{model}' 不是已配置的虚拟模型")
    if not providers:
        raise HTTPException(status_code=400, detail=f"虚拟模型 '{model}' 没有可用的路由链条")
    return providers


def _strip_gateway_prefix(msg: str) -> str:
    """剥离测试响应中由网关包装出来的错误前缀。"""
    if not msg:
        return msg
    prefix = "Error: Current provider response failed: "
    if msg.startswith(prefix):
        return msg[len(prefix):]
    if msg.startswith("All ") and " error: " in msg:
        return msg.split(" error: ", 1)[1]
    return msg


async def _read_test_response_preview(response: Any, limit: int = 800) -> str:
    """读取测试响应预览文本。"""
    preview = ""
    if hasattr(response, "body"):
        try:
            body = response.body
            if isinstance(body, bytes):
                preview = body.decode("utf-8", errors="ignore")[:limit]
            else:
                preview = str(body)[:limit]
        except Exception:
            pass
    elif hasattr(response, "body_iterator"):
        chunks = []
        total = 0
        try:
            async for chunk in response.body_iterator:
                if isinstance(chunk, bytes):
                    chunk = chunk.decode("utf-8", errors="ignore")
                else:
                    chunk = str(chunk)
                chunks.append(chunk)
                total += len(chunk)
                if total > limit:
                    break
        except Exception:
            pass
        preview = "".join(chunks)[:limit]
    return preview


async def _extract_test_result(response: Any, start_time: float) -> Dict[str, Any]:
    """从 handler 响应中提取渠道测试结果。"""
    latency_ms = int((time() - start_time) * 1000)
    status_code = response.status_code
    preview = await _read_test_response_preview(response)

    success = 200 <= status_code < 300
    auth_failed = status_code in (401, 403)

    error_detail = None
    if not success and preview:
        try:
            resp_json = json.loads(preview)
            if isinstance(resp_json, dict):
                err_obj = resp_json.get("error")
                if isinstance(err_obj, dict):
                    error_detail = _strip_gateway_prefix(err_obj.get("message") or str(err_obj))
                elif err_obj:
                    error_detail = _strip_gateway_prefix(str(err_obj))
                elif resp_json.get("detail"):
                    error_detail = _strip_gateway_prefix(str(resp_json["detail"]))
        except (json.JSONDecodeError, ValueError):
            error_detail = _strip_gateway_prefix(preview)
        if error_detail:
            error_detail = scrub_sensitive_error_text(error_detail)

    return {
        "success": success,
        "latency_ms": latency_ms,
        "message": "测试成功" if success else f"HTTP {status_code}",
        "error": error_detail,
        "upstream_status_code": status_code,
        "auth_failed": auth_failed,
        "response_preview": preview if success else None,
    }


def _normalize_oauth_balance_key_ids(api_value: Any) -> list[str]:
    """把 provider.api / api_key 归一化为 OAuth key_id 列表。"""
    if isinstance(api_value, list):
        raw_items = api_value
    elif api_value:
        raw_items = [api_value]
    else:
        raw_items = []

    key_ids: list[str] = []
    for item in raw_items:
        if isinstance(item, dict) and len(item) == 1:
            key_id = str(next(iter(item.keys())) or "").strip()
        else:
            key_id = str(item or "").strip()
        if not key_id or key_id.startswith("!"):
            continue
        key_ids.append(key_id)
    return key_ids


def _coerce_oauth_percent(value: Any) -> Optional[float]:
    """把 OAuth quota 百分比转换成 0 到 100 之间的浮点数。"""
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(max(0.0, min(100.0, number)), 10)


def _oauth_quota_to_balance_result(quota: Any, error: Optional[str] = None) -> Dict[str, Any]:
    """把 OAuthManager.fetch_quota 的返回值转换为前端现有 BalanceResult 形状。"""
    if error or not isinstance(quota, dict):
        return {
            "supported": True,
            "value_type": "percent",
            "total": None,
            "used": None,
            "available": None,
            "percent": None,
            "quota_inner": None,
            "quota_outer": None,
            "raw": None,
            "error": error or "OAuth 额度不可用",
        }

    quota_inner = _coerce_oauth_percent(quota.get("quota_inner"))
    quota_outer = _coerce_oauth_percent(quota.get("quota_outer"))
    percentages = [pct for pct in (quota_inner, quota_outer) if pct is not None]
    percent = min(percentages) if percentages else None
    total = 100.0 if percent is not None else None
    used = round(100.0 - percent, 10) if percent is not None else None
    extra = {}
    if quota.get("extra_usage_enabled"):
        extra["extra_usage_enabled"] = True
        extra["extra_usage_limit"] = quota.get("extra_usage_monthly_limit")
        extra["extra_usage_used"] = quota.get("extra_usage_used")
        extra["extra_usage_utilization"] = quota.get("extra_usage_utilization")

    return {
        "supported": True,
        "value_type": "percent",
        "total": total,
        "used": used,
        "available": percent,
        "percent": percent,
        "quota_inner": quota_inner,
        "quota_outer": quota_outer,
        **extra,
        "raw": quota.get("raw") if isinstance(quota.get("raw"), dict) else None,
        "error": None,
    }


def _append_quota_snapshot_fields(result: Dict[str, Any]) -> Dict[str, Any]:
    """在旧 BalanceResult 响应上追加 QuotaSnapshot 新字段。"""
    if not isinstance(result, dict):
        return result

    from core.quota.normalizers import from_balance_result, from_oauth_account

    balance_snapshot = from_balance_result(result)
    if result.get("quota_inner") is not None or result.get("quota_outer") is not None:
        snapshot = from_oauth_account(result)
        if not snapshot.gauges:
            snapshot.gauges.extend(balance_snapshot.gauges)
    else:
        snapshot = balance_snapshot

    snapshot_fields = snapshot.to_dict()
    merged = dict(result)
    for key, default in (("gauges", []), ("metrics", {}), ("extensions", {})):
        if merged.get(key) is None:
            merged[key] = snapshot_fields.get(key, default.copy())
    return merged


def _aggregate_oauth_balance_results(results: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """合并多个 OAuth 账号的 BalanceResult，并保留逐账号 results。"""
    if not results:
        return {
            "supported": False,
            "value_type": "percent",
            "total": None,
            "used": None,
            "available": None,
            "percent": None,
            "quota_inner": None,
            "quota_outer": None,
            "raw": None,
            "error": "未配置 OAuth 账号标识",
            "results": {},
        }

    if len(results) == 1:
        key_id, result = next(iter(results.items()))
        merged = dict(result)
        merged["results"] = {key_id: result}
        return merged

    percentages = [
        result.get("percent")
        for result in results.values()
        if result.get("error") is None and result.get("percent") is not None
    ]
    percent = min(percentages) if percentages else None
    total = 100.0 if percent is not None else None
    used = round(100.0 - percent, 10) if percent is not None else None
    has_success = any(result.get("error") is None for result in results.values())
    return {
        "supported": True,
        "value_type": "percent",
        "total": total,
        "used": used,
        "available": percent,
        "percent": percent,
        "quota_inner": None,
        "quota_outer": None,
        "raw": results,
        "error": None if has_success else "OAuth 额度不可用",
        "results": results,
    }


async def _query_oauth_channel_balance(app: Any, provider: Dict[str, Any]) -> Dict[str, Any]:
    """通过 OAuthManager 查询 OAuth 渠道账号额度。"""
    channel_id = str(provider.get("provider") or "").strip()
    key_ids = _normalize_oauth_balance_key_ids(provider.get("api"))
    if not key_ids:
        return _aggregate_oauth_balance_results({})
    if not channel_id:
        return _aggregate_oauth_balance_results({
            key_id: _oauth_quota_to_balance_result(None, "未配置 OAuth 渠道名")
            for key_id in key_ids
        })

    oauth_manager = getattr(app.state, "oauth_manager", None) if app is not None else None
    fetch_quota = getattr(oauth_manager, "fetch_quota", None)
    if not callable(fetch_quota):
        return _aggregate_oauth_balance_results({
            key_id: _oauth_quota_to_balance_result(None, "OAuth 管理器不可用")
            for key_id in key_ids
        })

    async def fetch_one(key_id: str) -> tuple[str, Dict[str, Any]]:
        try:
            quota = await fetch_quota(channel_id, key_id, force=True)
            return key_id, _oauth_quota_to_balance_result(quota)
        except Exception as exc:
            safe_exc = scrub_sensitive_error_text(str(exc))
            logger.warning(f"OAuth balance query failed for {key_id}: {safe_exc}")
            return key_id, _oauth_quota_to_balance_result(None, f"OAuth 额度查询失败: {safe_exc}"[:500])

    pairs = await asyncio.gather(*(fetch_one(key_id) for key_id in key_ids))
    return _aggregate_oauth_balance_results(dict(pairs))
