"""
模型计费价格解析与 Prompt Caching 折扣折算模块。

由 core.stats 统一重新导出，保持外部调用兼容。
"""

from functools import lru_cache
from typing import Any, Dict, Optional


@lru_cache(maxsize=512)
def _parse_price_str_cached(price_text: str) -> Optional[tuple[float, float, float]]:
    parts = [p.strip() for p in price_text.split(",")]
    try:
        prompt_price = float(parts[0]) if len(parts) > 0 and parts[0] != "" else 0.0
        completion_price = float(parts[1]) if len(parts) > 1 and parts[1] != "" else 0.0
        cached_price = float(parts[2]) if len(parts) > 2 and parts[2] != "" else prompt_price
    except (ValueError, TypeError):
        return None
    return prompt_price, completion_price, cached_price


def _parse_price_str(price_str: Any) -> Optional[tuple[float, float, float]]:
    """解析 '输入,输出,缓存输入' 格式的价格字符串。"""
    if price_str is None:
        return None
    return _parse_price_str_cached(str(price_str))


def _match_model_price(model_price_dict: dict, model_name: str):
    """
    在一个 model_price 字典中，按前缀匹配模型名，返回 (prompt_price, completion_price, cached_price) 或 None。

    匹配规则：遍历字典 key，如果 model_name 以该 key 开头则命中；
    多个前缀同时匹配时，取最长的那个（最精确匹配）。
    """
    if not model_price_dict or not model_name:
        return None
    # 精确命中且不存在更长前缀键时直接返回
    best_key: Optional[str] = None
    best_len = -1
    for k in model_price_dict:
        if k and k != "default" and len(k) > best_len and model_name.startswith(k):
            best_key = k
            best_len = len(k)
    if best_key is not None:
        return _parse_price_str(model_price_dict[best_key])
    return None


def _get_provider_by_name(app: Any, provider_name: str) -> Optional[Dict[str, Any]]:
    state = getattr(app, "state", None)
    if state is None:
        return None
    config = getattr(state, "config", None)
    if not isinstance(config, dict):
        return None
    providers = config.get("providers")
    if not isinstance(providers, list) or not providers:
        return None

    cached = getattr(state, "_providers_by_name_cache", None)
    plen = len(providers)
    if cached is None or cached[0] is not providers or cached[1] != plen:
        pmap = {
            p["provider"]: p
            for p in providers
            if isinstance(p, dict) and "provider" in p
        }
        cached = (providers, plen, pmap)
        setattr(state, "_providers_by_name_cache", cached)
    else:
        pmap = cached[2]

    found = pmap.get(provider_name)
    if found is not None and found.get("provider") == provider_name:
        return found
    for p in providers:
        if isinstance(p, dict) and p.get("provider") == provider_name:
            return p
    return None


def get_current_model_prices(app, model_name: str, provider_name: str = None):
    """
    根据配置返回指定模型的 prompt_price、completion_price 和 cached_price（单位：$/M tokens）。

    查找优先级：
    1. 渠道级 provider.preferences.model_price（前缀匹配）
    2. 全局 preferences.model_price（前缀匹配）
    3. 外部价格库 fallback
    4. 渠道 / 全局 default 兜底
    5. 都未配置 → 返回 (0.0, 0.0, 0.0)
    """
    from utils import safe_get
    from .default_prices import lookup_price, strip_upstream_context_tag
    try:
        provider_prices = {}
        global_prices = safe_get(app.state.config, 'preferences', 'model_price', default={})

        # 1. 渠道级：O(1) 查找 provider -> 去 model_prefix -> 精确/前缀匹配（不用 default）
        if provider_name:
            p = _get_provider_by_name(app, provider_name)
            if p is not None:
                prefix = (p.get('model_prefix') or '').strip()
                if prefix and model_name.startswith(prefix):
                    model_name = model_name[len(prefix):]
                provider_prices = safe_get(p, 'preferences', 'model_price', default={})
                result = _match_model_price(provider_prices, model_name)
                if result is not None:
                    return result
                model_name = strip_upstream_context_tag(model_name)
                result = _match_model_price(provider_prices, model_name)
                if result is not None:
                    return result

        # 2. 全局精确/前缀匹配（不用 default）
        result = _match_model_price(global_prices, model_name)
        if result is not None:
            return result

        stripped_model_name = strip_upstream_context_tag(model_name, allow_channel_prefix=True)
        if stripped_model_name != model_name:
            model_name = stripped_model_name
            result = _match_model_price(global_prices, model_name)
            if result is not None:
                return result

        # 3. 外部价格库 fallback
        result = lookup_price(model_name)
        if result is not None:
            return result

        # 4. 渠道 default 兜底
        if provider_prices.get("default") is not None:
            result = _parse_price_str(provider_prices["default"])
            if result is not None:
                return result

        # 5. 全局 default 兜底
        if global_prices.get("default") is not None:
            result = _parse_price_str(global_prices["default"])
            if result is not None:
                return result

        # 6. 都未配置，不计费
        return 0.0, 0.0, 0.0
    except Exception:
        return 0.0, 0.0, 0.0


def _unpack_model_prices(price_result) -> tuple[float, float, float]:
    """统一把二元组补齐为三元组，第三段缺省时使用 prompt_price。"""
    if len(price_result) == 3:
        return price_result
    prompt_price, completion_price = price_result
    return prompt_price, completion_price, prompt_price


def _apply_cached_prompt_price(current_info: dict, prompt_price: float, cached_price: float) -> None:
    cached_tokens = current_info.get("cached_tokens") or 0
    prompt_tokens = current_info.get("prompt_tokens") or 0
    if cached_tokens > 0 and prompt_tokens > 0 and cached_price != prompt_price:
        billable_cached = min(cached_tokens, prompt_tokens)
        non_cached = prompt_tokens - billable_cached
        effective = (non_cached * prompt_price + billable_cached * cached_price) / prompt_tokens
        current_info["prompt_price"] = round(effective, 10)
