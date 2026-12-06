"""
请求处理器（ModelRequestHandler）配套辅助工具模块。

承载 LRU 游标字典、OAuth Key 解析、最终错误出站拦截器包装、渠道偏好/超时配置解析等独立辅助职责，
由 core.handler 重新导出以保持兼容。
"""

from collections import OrderedDict
from typing import Any, Dict, List, Optional, TYPE_CHECKING

from fastapi.responses import JSONResponse
from starlette.responses import Response

from core.json_utils import json_loads
from core.log_config import logger
from core.stats import batch_update_channel_stats, update_channel_stats
from utils import safe_get

if TYPE_CHECKING:
    from fastapi import FastAPI


class LRUDict(OrderedDict):
    def __init__(self, maxsize: int = 500):
        super().__init__()
        self._maxsize = maxsize

    def __getitem__(self, key):
        value = super().__getitem__(key)
        self.move_to_end(key)
        return value

    def __setitem__(self, key, value):
        if key in self:
            self.move_to_end(key)
        super().__setitem__(key, value)
        if len(self) > self._maxsize:
            self.popitem(last=False)

    def get(self, key, default=None):
        if key in self:
            return self[key]
        return default


async def resolve_oauth_api_key(
    app: Optional["FastAPI"],
    api_key: Optional[str],
    channel_id: Optional[str] = None,
) -> Optional[str]:
    """把指定渠道下的 OAuth key_id 解析成 access_token，静态 key 原样返回。"""
    if not api_key or not channel_id or app is None:
        return api_key
    oauth_manager = getattr(app.state, "oauth_manager", None)
    if oauth_manager is None:
        return api_key
    resolved = await oauth_manager.resolve(channel_id, api_key)
    if resolved is not None:
        from core.middleware import request_info
        current_info = request_info.get()
        if isinstance(current_info, dict):
            current_info["_oauth_resolved"] = True
            metadata_getter = getattr(oauth_manager, "get_credential_metadata", None)
            metadata = metadata_getter(channel_id, api_key) if callable(metadata_getter) else None
            if metadata:
                current_info["_oauth_credential_metadata"] = metadata
        return resolved
    return api_key


async def _apply_final_outbound_interceptors_to_response(
    response: Response,
    engine: str,
    model: str,
    provider: Dict[str, Any],
    api_key_info: Dict[str, Any],
    provider_enabled_plugins: Optional[List[str]],
    key_enabled_plugins: Optional[List[str]],
) -> Response:
    """对最终 JSON 响应执行渠道出站和 Key 出站拦截器。"""
    if not isinstance(response, JSONResponse):
        return response
    try:
        body = getattr(response, "body", b"")
        if isinstance(body, (bytes, bytearray, str)):
            response_chunk = json_loads(body) if body else None
        else:
            return response
        if response_chunk is None:
            return response

        from core.plugins.interceptors import apply_channel_outbound_interceptors, apply_key_outbound_interceptors
        response_chunk = await apply_channel_outbound_interceptors(
            response_chunk, engine, model, provider, is_stream=False, enabled_plugins=provider_enabled_plugins
        )
        response_chunk = await apply_key_outbound_interceptors(
            response_chunk, engine, model, api_key_info, is_stream=False, enabled_plugins=key_enabled_plugins
        )
        headers = {
            key: value for key, value in dict(response.headers).items()
            if str(key).lower() != "content-length"
        }
        return JSONResponse(status_code=response.status_code, content=response_chunk, headers=headers)
    except Exception as outbound_err:
        logger.error(f"Final outbound interceptors error: {outbound_err}")
        return response


def _fill_failure_provider_info(
    current_info: Dict[str, Any],
    provider_name: Optional[str],
    request_model_name: str,
) -> None:
    provider_value = provider_name if provider_name else None
    current_info["provider"] = provider_value
    if not current_info.get("provider_id"):
        current_info["provider_id"] = provider_value
    if not current_info.get("model"):
        current_info["model"] = request_model_name


def _channel_stats_item_from_call(args: tuple, kwargs: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """把 update_channel_stats 的调用参数转换为批量写入所需的字典。"""
    required_names = ("request_id", "provider", "model", "api_key", "success")
    values: Dict[str, Any] = {}
    for index, name in enumerate(required_names):
        if len(args) > index:
            values[name] = args[index]
        elif name in kwargs:
            values[name] = kwargs[name]
        else:
            return None
    values["provider_api_key"] = args[5] if len(args) > 5 else kwargs.get("provider_api_key")
    return values


async def _flush_channel_stats_batch(batch: List[tuple]) -> None:
    """批量刷新 channel stats，非标准调用回退到原函数逐条执行。"""
    batch_items: List[Dict[str, Any]] = []
    fallback_calls: List[tuple] = []
    for func, args, kwargs in batch:
        if func is update_channel_stats:
            item = _channel_stats_item_from_call(args, kwargs)
            if item is not None:
                batch_items.append(item)
                continue
        fallback_calls.append((func, args, kwargs))

    if batch_items:
        try:
            await batch_update_channel_stats(batch_items)
        except Exception as e:
            logger.error(f"Error updating channel stats (batch): {e}")

    for func, args, kwargs in fallback_calls:
        try:
            await func(*args, **kwargs)
        except Exception as e:
            logger.error(f"Error updating channel stats: {str(e)}")


def get_preference_value(provider_timeouts: Dict[str, Any], original_model: str) -> Optional[int]:
    """根据模型名获取偏好值（如超时时间）。"""
    if not provider_timeouts:
        return None
    lowered_model = original_model.lower()
    if lowered_model in provider_timeouts:
        return provider_timeouts[lowered_model]
    if original_model in provider_timeouts:
        return provider_timeouts[original_model]
    for timeout_model, val in provider_timeouts.items():
        if timeout_model != "default" and str(timeout_model).lower() in lowered_model:
            return val
    return provider_timeouts.get("default", None)


def get_preference(
    preference_config: Dict[str, Any],
    channel_id: str,
    original_request_model: tuple,
    default_value: int,
) -> int:
    """按照 channel_id -> request_model_name -> original_model -> global default 的顺序查找偏好配置值。"""
    original_model, request_model_name = original_request_model
    provider_timeouts = safe_get(preference_config, channel_id, default=preference_config["global"])
    timeout_value = get_preference_value(provider_timeouts, request_model_name)
    if timeout_value is None:
        timeout_value = get_preference_value(provider_timeouts, original_model)
    if timeout_value is None:
        timeout_value = get_preference_value(preference_config["global"], original_model)
    if timeout_value is None:
        timeout_value = preference_config["global"].get("default", default_value)
    return timeout_value


def _clone_request_data_for_channel_attempt(request_data: Any) -> Any:
    """为单个 provider 尝试复制请求对象。"""
    try:
        return request_data.model_copy(deep=True)
    except Exception as clone_err:
        logger.debug(f"Failed to clone request_data for channel inbound attempt: {clone_err}")
        return request_data


def normalize_keepalive_interval(keepalive_interval: Any, timeout_value: Any) -> Optional[int]:
    """把 keepalive_interval 规范化为可用于 SSE 心跳的正整数秒数。"""
    try:
        interval = int(keepalive_interval)
    except (TypeError, ValueError):
        return None
    if interval <= 0:
        return None
    try:
        timeout = int(timeout_value)
    except (TypeError, ValueError):
        timeout = 0
    if timeout > 0 and interval >= timeout:
        return None
    return interval


def normalize_stream_header_timeout(header_timeout: Any, timeout_value: Any) -> Optional[float]:
    """把流式响应头/首包超时规范化为正数秒数（支持 int/float，<=0 表示禁用）。"""
    try:
        ht = float(header_timeout)
    except (TypeError, ValueError):
        return None
    if ht <= 0:
        return None
    try:
        timeout = float(timeout_value)
    except (TypeError, ValueError):
        timeout = 0.0
    if timeout > 0 and ht > timeout:
        return timeout
    return int(ht) if ht.is_integer() else ht
