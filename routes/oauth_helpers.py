"""OAuth 路由辅助函数与状态管理模块。"""

import base64
import html
import json
import secrets
import time
from datetime import datetime, timezone

from fastapi import Request
from fastapi.responses import HTMLResponse

from core.ip_blacklist import _is_trusted_proxy

OAUTH_REDIRECT_URIS: dict[str, str] = {}

OAUTH_FLOW_TTL_SECONDS = 300
MAX_PENDING_OAUTH_FLOWS = 256
_pending_flows: dict[str, dict] = {}


def _encode_oauth_state(provider: str) -> str:
    """把 provider name 编码进 OAuth state。"""
    payload = {"nonce": secrets.token_urlsafe(32), "provider": provider}
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode_oauth_state_provider(state: str) -> str | None:
    """从 OAuth state 中解出 provider name；旧 state 或损坏 state 返回 None。"""
    try:
        padding = "=" * (-len(state) % 4)
        raw = base64.urlsafe_b64decode((state + padding).encode("ascii"))
        payload = json.loads(raw.decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    provider = str(payload.get("provider") or "").strip()
    return provider or None


def _cleanup_expired_flows(now: float | None = None) -> None:
    """清理超过 TTL 的 OAuth pending flow。"""
    current = time.time() if now is None else now
    expired = [
        key
        for key, value in _pending_flows.items()
        if current - float(value.get("created_at", 0)) > OAUTH_FLOW_TTL_SECONDS
    ]
    for key in expired:
        _pending_flows.pop(key, None)
    while len(_pending_flows) > MAX_PENDING_OAUTH_FLOWS:
        oldest_key = min(
            _pending_flows,
            key=lambda k: float(_pending_flows[k].get("created_at", 0)),
        )
        _pending_flows.pop(oldest_key, None)


def _first_header_value(value: str | None) -> str:
    """取代理转发头中的第一个有效值。"""
    if not value:
        return ""
    return value.split(",", 1)[0].strip()


def _build_redirect_uri(request: Request) -> str:
    """根据当前请求构建 Zoaholic 直连 OAuth callback 地址。"""
    client = getattr(request, "client", None)
    peer_host = getattr(client, "host", None)
    trust_forwarded = peer_host is None or _is_trusted_proxy(peer_host)
    scheme = (
        (_first_header_value(request.headers.get("x-forwarded-proto")) if trust_forwarded else "")
        or request.url.scheme
    )
    host = (
        (_first_header_value(request.headers.get("x-forwarded-host")) if trust_forwarded else "")
        or _first_header_value(request.headers.get("host"))
        or request.url.netloc
    )
    return f"{scheme}://{host}/v1/oauth/callback"


def _oauth_error_page(title: str, message: str, status_code: int = 400) -> HTMLResponse:
    """生成 OAuth 失败提示页。"""
    safe_title = html.escape(title)
    safe_message = html.escape(message)
    return HTMLResponse(f"<h2>{safe_title}</h2><p>{safe_message}</p>", status_code=status_code)


def _oauth_success_page(key_id: str, state: str, provider: str, already_exists: bool = False) -> HTMLResponse:
    """生成 OAuth 成功提示页，并通知前端窗口刷新账号列表。"""
    safe_key_id = html.escape(key_id)
    script_nonce = secrets.token_urlsafe(16)
    message_payload = (
        json.dumps(
            {"type": "oauth_callback_success", "key_id": key_id, "state": state, "provider": provider, "already_exists": already_exists},
            ensure_ascii=False,
        )
        .replace("&", "\\u0026")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
    )
    csp_header = (
        f"default-src 'self'; script-src 'nonce-{script_nonce}'; style-src 'unsafe-inline'; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    )
    return HTMLResponse(
        f"""
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>登录成功</title>
<style>
  body {{ font-family: system-ui, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #0a0a0a; color: #e5e5e5; }}
  .card {{ text-align: center; padding: 2rem; border-radius: 1rem; background: #1a1a1a; border: 1px solid #333; max-width: 400px; }}
  h2 {{ color: #22c55e; margin-bottom: 0.5rem; }}
  p {{ color: #999; font-size: 0.9rem; }}
  .email {{ color: #60a5fa; font-family: monospace; }}
</style>
</head>
<body>
<div class="card">
  <h2>登录成功</h2>
  <p>账号 <span class="email">{safe_key_id}</span> 已添加到 Miora</p>
  <p>此窗口将在 3 秒后自动关闭</p>
</div>
<script nonce="{script_nonce}">
  if (window.opener) {{
    window.opener.postMessage({message_payload}, window.location.origin);
  }}
  setTimeout(() => window.close(), 3000);
</script>
</body>
</html>
""",
        headers={"Content-Security-Policy": csp_header},
    )


def _token_data_from_body(body: dict) -> dict:
    """从导入请求中剥离路由控制字段，仅保留凭据字段。"""
    return {k: v for k, v in body.items() if k not in {"key_id", "type", "provider", "service_account_json"}}


def _first_non_empty_string(*values) -> str:
    """返回第一个非空字符串值。"""
    for value in values:
        if value is None:
            continue
        text = str(value).strip()
        if text:
            return text
    return ""


def _utc_iso_from_timestamp(value) -> str | None:
    """把 unix timestamp 秒转换为 ISO 8601 UTC 字符串。"""
    if value is None or value == "":
        return None
    try:
        timestamp = float(value)
        return datetime.fromtimestamp(timestamp, timezone.utc).isoformat().replace("+00:00", "Z")
    except (TypeError, ValueError, OSError, OverflowError):
        return None


def _parse_batch_expiry_epoch(value) -> float | None:
    """把批量导入凭据中的过期时间解析为 epoch 秒。"""
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if not text:
        return None
    try:
        return float(text)
    except (TypeError, ValueError):
        pass
    try:
        normalized = text.replace("Z", "+00:00") if text.endswith("Z") else text
        parsed = datetime.fromisoformat(normalized)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except (TypeError, ValueError, OSError, OverflowError):
        return None


def _batch_token_is_expired(token_data: dict, now: float | None = None) -> bool:
    """判断批量导入的凭据是否已经过期。"""
    expiry_value = token_data.get("expires_at")
    if expiry_value is None:
        expiry_value = token_data.get("expiry")
    expiry_epoch = _parse_batch_expiry_epoch(expiry_value)
    current = time.time() if now is None else now
    return expiry_epoch is not None and expiry_epoch <= current


def _unknown_batch_import_item(item=None) -> dict:
    """生成未知格式的 normalize 结果。"""
    token_data = dict(item) if isinstance(item, dict) else {}
    key_id = _first_non_empty_string(
        token_data.get("key_id"),
        token_data.get("email"),
        token_data.get("name"),
    ) or "unknown"
    return {"key_id": key_id, "token_data": token_data, "source_format": "unknown"}


def _normalize_sub2api_account(account) -> dict:
    """把 sub2api 单个账号转换为统一导入结构。"""
    if not isinstance(account, dict):
        return {"key_id": "unknown", "token_data": {}, "source_format": "sub2api"}
    credentials = account.get("credentials")
    token_data = dict(credentials) if isinstance(credentials, dict) else {}
    expires_at = _utc_iso_from_timestamp(token_data.get("expires_at"))
    if expires_at:
        token_data["expires_at"] = expires_at
    key_id = _first_non_empty_string(
        account.get("name"),
        token_data.get("email"),
        token_data.get("chatgpt_account_id"),
        token_data.get("account_id"),
    ) or "unknown"
    return {"key_id": key_id, "token_data": token_data, "source_format": "sub2api"}


def _normalize_cpa_import_item(item) -> dict:
    """把 CPA 单文件凭据转换为统一导入结构。"""
    if not isinstance(item, dict):
        return _unknown_batch_import_item(item)

    token_data = dict(item)

    if "expiry" in item:
        key_id = _first_non_empty_string(item.get("email")) or "unknown"
        if item.get("expiry"):
            token_data["expires_at"] = item.get("expiry")
        return {"key_id": key_id, "token_data": token_data, "source_format": "cpa_gemini"}

    account = item.get("account") if isinstance(item.get("account"), dict) else {}
    organization = item.get("organization") if isinstance(item.get("organization"), dict) else {}
    if account or organization or "expires_in" in item:
        key_id = _first_non_empty_string(
            account.get("email_address"),
            item.get("email"),
            organization.get("uuid"),
            account.get("uuid"),
        ) or "unknown"
        email = _first_non_empty_string(account.get("email_address"), item.get("email"))
        if email:
            token_data["email"] = email
        account_uuid = _first_non_empty_string(account.get("uuid"))
        if account_uuid:
            token_data["account_id"] = account_uuid
        org_uuid = _first_non_empty_string(organization.get("uuid"))
        if org_uuid:
            token_data["organization_id"] = org_uuid
        org_name = _first_non_empty_string(organization.get("name"))
        if org_name:
            token_data["organization_name"] = org_name
        try:
            expires_in = float(item.get("expires_in") or 0)
        except (TypeError, ValueError):
            expires_in = 0
        if expires_in > 0:
            expires_at = time.time() + expires_in
            token_data["expires_at"] = expires_at
            token_data["expired"] = _utc_iso_from_timestamp(expires_at)
        return {"key_id": key_id, "token_data": token_data, "source_format": "cpa_claude"}

    user = item.get("user") if isinstance(item.get("user"), dict) else {}
    if user or "expires_at" in item:
        key_id = _first_non_empty_string(user.get("email"), item.get("email"), user.get("id")) or "unknown"
        email = _first_non_empty_string(user.get("email"), item.get("email"))
        if email:
            token_data["email"] = email
        account_id = _first_non_empty_string(user.get("id"), item.get("account_id"))
        if account_id:
            token_data["account_id"] = account_id
        return {"key_id": key_id, "token_data": token_data, "source_format": "cpa_codex"}

    if item.get("token_type") and item.get("email"):
        key_id = _first_non_empty_string(item.get("email")) or "unknown"
        return {"key_id": key_id, "token_data": token_data, "source_format": "cpa_gemini"}

    return _unknown_batch_import_item(item)


def _normalize_batch_import_data(data) -> list[dict]:
    """把 sub2api 或 CPA 导出数据统一转换为批量导入账号列表。"""
    if isinstance(data, dict) and isinstance(data.get("accounts"), list):
        return [_normalize_sub2api_account(account) for account in data.get("accounts", [])]
    if isinstance(data, list):
        results = []
        for item in data:
            if isinstance(item, str) and item.strip():
                results.append({
                    "key_id": f"token_{len(results) + 1}",
                    "token_data": {"refresh_token": item.strip()},
                    "source_format": "refresh_token",
                })
            else:
                results.append(_normalize_cpa_import_item(item))
        return results
    if isinstance(data, dict) and "access_token" in data:
        return [_normalize_cpa_import_item(data)]
    if isinstance(data, dict):
        return [_unknown_batch_import_item(data)]
    return [{"key_id": "unknown", "token_data": {}, "source_format": "unknown"}]


def _key_exists_in_provider(app, channel_id: str, key_id: str) -> bool:
    """检查 key_id 是否已存在于指定渠道的 api 列表中。"""
    providers = (getattr(getattr(app, "state", None), "config", None) or {}).get("providers", [])
    for p in providers:
        if not isinstance(p, dict):
            continue
        if p.get("provider") != channel_id:
            continue
        api_list = p.get("api", [])
        if isinstance(api_list, str):
            api_list = [api_list]
        if not isinstance(api_list, list):
            break
        for item in api_list:
            if isinstance(item, dict) and len(item) == 1:
                raw_key = str(next(iter(item.keys()))).strip()
                clean = raw_key[1:] if raw_key.startswith("!") else raw_key
            elif isinstance(item, str):
                clean = item.strip()[1:] if item.strip().startswith("!") else item.strip()
            else:
                continue
            if clean == key_id:
                return True
        break
    return False


def _replace_api_key_id_entry(item, old_key_id: str, new_key_id: str):
    """替换 api 列表中的一个 key_id 条目。"""
    if isinstance(item, dict) and len(item) == 1:
        raw_key, label = next(iter(item.items()))
        raw_key = str(raw_key).strip()
        disabled = raw_key.startswith("!")
        clean_key = raw_key[1:] if disabled else raw_key
        if clean_key != old_key_id:
            return item, False
        replaced_key = f"!{new_key_id}" if disabled else new_key_id
        return {replaced_key: label}, True

    if isinstance(item, str):
        raw_key = item.strip()
        disabled = raw_key.startswith("!")
        clean_key = raw_key[1:] if disabled else raw_key
        if clean_key != old_key_id:
            return item, False
        return f"!{new_key_id}" if disabled else new_key_id, True

    return item, False


async def _sync_provider_api_key_rename(app, channel_id: str, old_key_id: str, new_key_id: str) -> bool:
    """把 OAuth 账号改名同步到当前 provider 的 api 配置并持久化。"""
    config = getattr(app.state, "config", None) if app is not None else None
    if not isinstance(config, dict):
        return False
    providers = config.get("providers")
    if not isinstance(providers, list):
        return False

    changed = False
    for provider in providers:
        if not isinstance(provider, dict):
            continue
        provider_name = str(provider.get("provider") or provider.get("name") or "").strip()
        if provider_name != channel_id:
            continue

        api_value = provider.get("api")
        if isinstance(api_value, list):
            replaced_items = []
            for item in api_value:
                replaced, item_changed = _replace_api_key_id_entry(item, old_key_id, new_key_id)
                replaced_items.append(replaced)
                changed = changed or item_changed
            if changed:
                provider["api"] = replaced_items
        elif isinstance(api_value, str) or (isinstance(api_value, dict) and len(api_value) == 1):
            replaced, changed = _replace_api_key_id_entry(api_value, old_key_id, new_key_id)
            if changed:
                provider["api"] = replaced
        break

    if not changed:
        return False

    from routes.admin import persist_config

    await persist_config(app, sections_to_verify=["providers"], changed_providers={channel_id})
    return True


async def _sync_provider_api_key_add(app, channel_id: str, key_id: str) -> bool:
    """OAuth 导入成功后，把新 key_id 追加到当前 provider 的 api 列表并持久化。"""
    if not key_id:
        return False
    config = getattr(app.state, "config", None) if app is not None else None
    if not isinstance(config, dict):
        return False
    providers = config.get("providers")
    if not isinstance(providers, list):
        return False

    changed = False
    for provider in providers:
        if not isinstance(provider, dict):
            continue
        provider_name = str(provider.get("provider") or provider.get("name") or "").strip()
        provider_engine = str(provider.get("engine") or "").strip()
        if provider_name != channel_id and provider_engine != channel_id:
            continue

        api_value = provider.get("api")
        if isinstance(api_value, list):
            existing = set()
            for item in api_value:
                if isinstance(item, dict) and len(item) == 1:
                    raw_key = str(next(iter(item.keys()))).strip().lstrip("!")
                    existing.add(raw_key)
                elif isinstance(item, str):
                    existing.add(item.strip().lstrip("!"))
            if key_id not in existing:
                api_value.append(key_id)
                changed = True
        elif isinstance(api_value, str):
            if api_value.strip().lstrip("!") != key_id:
                provider["api"] = [api_value, key_id] if api_value.strip() else [key_id]
                changed = True
        elif api_value is None:
            provider["api"] = [key_id]
            changed = True
        break

    if not changed:
        return False

    from routes.admin import persist_config

    await persist_config(app, sections_to_verify=["providers"], changed_providers={channel_id})
    return True


def _require_provider_name(value: str | None) -> str | None:
    """规范化并校验 provider name。"""
    provider_name = str(value or "").strip()
    return provider_name or None
