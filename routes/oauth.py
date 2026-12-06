"""OAuth 管理路由。"""

import json
import secrets
import time
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse

from core.utils import scrub_sensitive_error_text
from routes.deps import verify_admin_api_key
from routes.oauth_helpers import (
    MAX_PENDING_OAUTH_FLOWS,
    OAUTH_FLOW_TTL_SECONDS,
    OAUTH_REDIRECT_URIS,
    _batch_token_is_expired,
    _build_redirect_uri,
    _cleanup_expired_flows,
    _decode_oauth_state_provider,
    _encode_oauth_state,
    _first_header_value,
    _first_non_empty_string,
    _key_exists_in_provider,
    _normalize_batch_import_data,
    _normalize_cpa_import_item,
    _normalize_sub2api_account,
    _oauth_error_page,
    _oauth_success_page,
    _parse_batch_expiry_epoch,
    _pending_flows,
    _replace_api_key_id_entry,
    _require_provider_name,
    _sync_provider_api_key_add,
    _sync_provider_api_key_rename,
    _token_data_from_body,
    _unknown_batch_import_item,
    _utc_iso_from_timestamp,
)

router = APIRouter(tags=["OAuth"])


@router.get("/v1/oauth/authorize", dependencies=[Depends(verify_admin_api_key)])
async def oauth_authorize(type: str, provider: str, request: Request, mode: str | None = None, origin: str | None = None):
    """发起 OAuth 授权，按 provider 能力返回直连回调或手动粘贴模式。"""
    channel_id = _require_provider_name(provider)
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)

    oauth_mgr = request.app.state.oauth_manager
    oauth_provider = oauth_mgr._providers.get(type)
    if not oauth_provider:
        return JSONResponse({"error": f"Unknown OAuth type: {type}"}, status_code=400)

    provider_mode = getattr(oauth_provider, "redirect_mode", "auto")
    effective_mode = mode or provider_mode
    if effective_mode not in {"auto", "manual"}:
        return JSONResponse({"error": f"Unsupported OAuth redirect mode: {effective_mode}"}, status_code=400)
    if mode and effective_mode != provider_mode:
        return JSONResponse(
            {"error": f"OAuth type {type} does not support {effective_mode} mode"},
            status_code=400,
        )

    state = _encode_oauth_state(channel_id)
    if effective_mode == "manual":
        redirect_uri = OAUTH_REDIRECT_URIS.get(
            type,
            getattr(oauth_provider, "localhost_redirect_uri", "http://localhost:8080/callback"),
        )
    else:
        default_redirect = _build_redirect_uri(request)
        if origin and origin.startswith(("http://", "https://")):
            parsed_origin = urlparse(origin)
            parsed_default = urlparse(default_redirect)
            if parsed_origin.netloc and parsed_origin.netloc.lower() == parsed_default.netloc.lower():
                redirect_uri = f"{parsed_origin.scheme}://{parsed_origin.netloc}/v1/oauth/callback"
            else:
                redirect_uri = default_redirect
        else:
            redirect_uri = default_redirect

    auth_url, verifier = oauth_provider.build_auth_url(state, redirect_uri)
    created_at = time.time()
    _pending_flows[state] = {
        "type": type,
        "provider": channel_id,
        "verifier": verifier,
        "redirect_uri": redirect_uri,
        "created_at": created_at,
        "mode": effective_mode,
    }
    _cleanup_expired_flows(created_at)
    return {"auth_url": auth_url, "state": state, "mode": effective_mode}


@router.post("/v1/oauth/exchange", dependencies=[Depends(verify_admin_api_key)])
async def oauth_exchange(request: Request):
    """前端捕获 OAuth code 后，调此端点完成 token 交换。"""
    body = await request.json()
    code = body.get("code")
    state = body.get("state")
    channel_id = _require_provider_name(body.get("provider"))
    if not code or not state:
        return JSONResponse({"error": "code and state are required"}, status_code=400)
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)

    state_provider = _decode_oauth_state_provider(state)
    if state_provider and state_provider != channel_id:
        return JSONResponse({"error": "provider does not match authorization state"}, status_code=400)

    flow = _pending_flows.get(state)
    if not flow:
        return JSONResponse({"error": "Invalid or expired state"}, status_code=400)
    if channel_id != flow.get("provider"):
        return JSONResponse({"error": "provider does not match authorization state"}, status_code=400)

    if time.time() - flow.get("created_at", 0) > OAUTH_FLOW_TTL_SECONDS:
        _pending_flows.pop(state, None)
        return JSONResponse({"error": "Authorization timed out"}, status_code=400)

    _pending_flows.pop(state, None)
    oauth_mgr = request.app.state.oauth_manager
    oauth_provider = oauth_mgr._providers.get(flow["type"])
    if not oauth_provider:
        return JSONResponse({"error": f"Unknown OAuth type: {flow['type']}"}, status_code=400)

    try:
        if hasattr(oauth_mgr, "exchange_code"):
            token_data = await oauth_mgr.exchange_code(
                channel_id=channel_id,
                type_name=flow["type"],
                code=code,
                redirect_uri=flow["redirect_uri"],
                code_verifier=flow["verifier"],
            )
        else:
            token_data = await oauth_provider.exchange_code(
                code=code,
                redirect_uri=flow["redirect_uri"],
                code_verifier=flow["verifier"],
            )
    except Exception as exc:
        return JSONResponse({"error": f"Token exchange failed: {scrub_sensitive_error_text(str(exc))}"}, status_code=500)

    email = str(token_data.get("email") or "").strip()
    key_id = email or f"oauth_{secrets.token_hex(4)}"
    already_exists = _key_exists_in_provider(request.app, channel_id, key_id)
    await oauth_mgr.register(channel_id, key_id, flow["type"], token_data)
    return {"message": "Account registered", "key_id": key_id, "already_exists": already_exists}


@router.get("/v1/oauth/callback")
async def oauth_callback(code: str, state: str, request: Request):
    """OAuth 回调，换取 token 并注册账号。"""
    flow = _pending_flows.pop(state, None)
    if not flow:
        return _oauth_error_page("授权失败", "无效或过期的 state 参数。请重新发起登录。", status_code=400)

    if time.time() - float(flow.get("created_at", 0)) > OAUTH_FLOW_TTL_SECONDS:
        return _oauth_error_page("授权失败", "授权超时，请重新发起登录。", status_code=400)

    state_provider = _decode_oauth_state_provider(state)
    channel_id = _require_provider_name(flow.get("provider") or state_provider)
    if state_provider and channel_id and state_provider != channel_id:
        return _oauth_error_page("授权失败", "state 中的 provider 与授权流程不一致。请重新发起登录。", status_code=400)
    if not channel_id:
        return _oauth_error_page("授权失败", "授权流程缺少 provider 信息，请重新发起登录。", status_code=400)

    oauth_mgr = request.app.state.oauth_manager
    oauth_provider = oauth_mgr._providers.get(flow["type"])
    if not oauth_provider:
        return _oauth_error_page("授权失败", f"未知 OAuth 类型: {flow['type']}", status_code=400)

    try:
        if hasattr(oauth_mgr, "exchange_code"):
            token_data = await oauth_mgr.exchange_code(
                channel_id=channel_id,
                type_name=flow["type"],
                code=code,
                redirect_uri=flow["redirect_uri"],
                code_verifier=flow["verifier"],
            )
        else:
            token_data = await oauth_provider.exchange_code(
                code=code,
                redirect_uri=flow["redirect_uri"],
                code_verifier=flow["verifier"],
            )
    except Exception as exc:
        return _oauth_error_page("授权失败", f"换取 token 出错: {scrub_sensitive_error_text(str(exc))}", status_code=500)

    email = str(token_data.get("email") or "").strip()
    key_id = email or f"oauth_{secrets.token_hex(4)}"
    already_exists = _key_exists_in_provider(request.app, channel_id, key_id)
    await oauth_mgr.register(channel_id, key_id, flow["type"], token_data)
    return _oauth_success_page(key_id, state, channel_id, already_exists=already_exists)


@router.post("/v1/oauth/import", dependencies=[Depends(verify_admin_api_key)])
async def import_account(request: Request):
    """手动导入 OAuth 账号。"""
    body = await request.json()
    channel_id = _require_provider_name(body.get("provider"))
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)
    type_name = body["type"]
    oauth_mgr = request.app.state.oauth_manager
    oauth_provider = oauth_mgr._providers.get(type_name)

    sa = body.get("service_account_json")
    if sa is not None:
        if isinstance(sa, str):
            try:
                sa = json.loads(sa)
            except Exception:
                return JSONResponse({"error": "service_account_json must be valid JSON"}, status_code=400)
        if not isinstance(sa, dict):
            return JSONResponse({"error": "service_account_json must be a JSON object"}, status_code=400)

        client_email = sa.get("client_email", "").strip()
        private_key = sa.get("private_key", "")
        project_id = sa.get("project_id", "").strip()

        if not client_email or not private_key:
            return JSONResponse({"error": "service_account_json missing client_email or private_key"}, status_code=400)

        token_data = {
            "client_email": client_email,
            "private_key": private_key,
            "email": client_email,
        }
        if project_id:
            token_data["project_id"] = project_id

        if oauth_provider:
            try:
                if hasattr(oauth_mgr, "refresh_provider"):
                    updated = await oauth_mgr.refresh_provider(type_name, token_data)
                else:
                    updated = await oauth_provider.refresh_token(token_data)
                already_exists = _key_exists_in_provider(request.app, channel_id, client_email)
                await oauth_mgr.register(channel_id, client_email, type_name, updated)
                if not already_exists:
                    await _sync_provider_api_key_add(request.app, channel_id, client_email)
                return {"message": "Service account imported", "key_id": client_email}
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to verify service account: {scrub_sensitive_error_text(str(e))}"},
                    status_code=400,
                )
        else:
            already_exists = _key_exists_in_provider(request.app, channel_id, client_email)
            await oauth_mgr.register(channel_id, client_email, type_name, token_data)
            if not already_exists:
                await _sync_provider_api_key_add(request.app, channel_id, client_email)
            return {"message": "Service account imported (unverified)", "key_id": client_email}

    key_id = body["key_id"]
    token_data = _token_data_from_body(body)
    try:
        if body.get("refresh_token") and oauth_provider:
            if hasattr(oauth_mgr, "refresh_provider"):
                updated = await oauth_mgr.refresh_provider(type_name, token_data)
            else:
                updated = await oauth_provider.refresh_token(token_data)
            email = updated.get("email")
            final_key_id = email if email else key_id
            already_exists = _key_exists_in_provider(request.app, channel_id, final_key_id)
            await oauth_mgr.register(channel_id, final_key_id, type_name, updated)
            if not already_exists:
                await _sync_provider_api_key_add(request.app, channel_id, final_key_id)
            return {"message": "Account imported", "key_id": final_key_id, "already_exists": already_exists}
        else:
            already_exists = _key_exists_in_provider(request.app, channel_id, key_id)
            await oauth_mgr.register(channel_id, key_id, type_name, token_data)
            if not already_exists:
                await _sync_provider_api_key_add(request.app, channel_id, key_id)
            return {"message": "Account imported", "key_id": key_id, "already_exists": already_exists}
    except Exception as e:
        return JSONResponse({"error": scrub_sensitive_error_text(str(e))}, status_code=400)


@router.post("/v1/oauth/batch_import", dependencies=[Depends(verify_admin_api_key)])
async def batch_import(request: Request):
    """批量导入 OAuth 账号（NDJSON 流式），兼容 sub2api 和 CPA 导出格式。"""
    body = await request.json()
    channel_id = _require_provider_name(body.get("provider"))
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)
    type_name = str(body.get("type") or "").strip()
    if not type_name:
        return JSONResponse({"error": "type is required"}, status_code=400)
    if "data" not in body:
        return JSONResponse({"error": "data is required"}, status_code=400)

    try:
        normalized_items = _normalize_batch_import_data(body.get("data"))
    except Exception as exc:
        return JSONResponse(
            {"error": f"Failed to parse batch import data: {scrub_sensitive_error_text(str(exc))}"},
            status_code=400,
        )

    oauth_mgr = request.app.state.oauth_manager
    oauth_provider = oauth_mgr._providers.get(type_name)
    total = len(normalized_items)

    def _event(obj: dict) -> str:
        return json.dumps(obj, ensure_ascii=False) + "\n"

    async def stream():
        success = 0
        failed = 0
        skipped = 0
        try:
            for idx, item in enumerate(normalized_items):
                key_id = _first_non_empty_string(item.get("key_id")) or "unknown"
                token_data = item.get("token_data") if isinstance(item.get("token_data"), dict) else {}
                token_data = dict(token_data)

                yield _event({"type": "progress", "index": idx, "total": total, "key_id": key_id})

                try:
                    if token_data.get("refresh_token") and oauth_provider:
                        if hasattr(oauth_mgr, "refresh_provider"):
                            token_data = await oauth_mgr.refresh_provider(type_name, token_data)
                        else:
                            token_data = await oauth_provider.refresh_token(token_data)

                    now_ts = time.time()
                    if not token_data.get("access_token"):
                        skipped += 1
                        item_ev = {"key_id": key_id, "status": "skipped", "error": "missing access_token"}
                    elif not token_data.get("refresh_token") and _batch_token_is_expired(token_data, now=now_ts):
                        skipped += 1
                        item_ev = {"key_id": key_id, "status": "skipped", "error": "token expired"}
                    elif token_data.get("refresh_token") and not oauth_provider and _batch_token_is_expired(token_data, now=now_ts):
                        skipped += 1
                        item_ev = {"key_id": key_id, "status": "skipped", "error": "token expired and refresh unavailable"}
                    else:
                        email = _first_non_empty_string(token_data.get("email"))
                        final_key_id = email or key_id
                        already_exists = _key_exists_in_provider(request.app, channel_id, final_key_id)
                        await oauth_mgr.register(channel_id, final_key_id, type_name, token_data)
                        if not already_exists:
                            await _sync_provider_api_key_add(request.app, channel_id, final_key_id)
                        success += 1
                        item_ev = {"key_id": final_key_id, "status": "success", "already_exists": already_exists}
                except Exception as exc:
                    failed += 1
                    item_ev = {"key_id": key_id, "status": "failed", "error": scrub_sensitive_error_text(str(exc))}

                yield _event({"type": "item", "index": idx, "total": total, **item_ev})

            yield _event({"type": "summary", "total": total, "success": success, "failed": failed, "skipped": skipped})
        except Exception as exc:
            yield _event({"type": "error", "error": scrub_sensitive_error_text(str(exc))})

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )


@router.get("/v1/oauth/accounts", dependencies=[Depends(verify_admin_api_key)])
async def list_accounts(request: Request, provider: str | None = None):
    """列出已导入的 OAuth 账号。"""
    channel_id = _require_provider_name(provider) if provider is not None else None
    return request.app.state.oauth_manager.list_accounts(channel_id=channel_id)


@router.get("/v1/oauth/accounts/{key_id}/quota", dependencies=[Depends(verify_admin_api_key)])
async def get_account_quota(key_id: str, request: Request, provider: str):
    """获取 OAuth 账号的额度信息。"""
    channel_id = _require_provider_name(provider)
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)
    try:
        quota = await request.app.state.oauth_manager.fetch_quota(channel_id, key_id)
    except Exception as exc:
        return JSONResponse({"error": f"Quota query failed: {scrub_sensitive_error_text(str(exc))}"}, status_code=502)
    if quota is None:
        return JSONResponse({"error": "Quota not available"}, status_code=404)
    return quota


@router.put("/v1/oauth/accounts/{key_id}/rename", dependencies=[Depends(verify_admin_api_key)])
async def rename_account(key_id: str, request: Request):
    """重命名 OAuth 账号标识符。"""
    body = await request.json()
    channel_id = _require_provider_name(body.get("provider"))
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)
    new_key_id = str(body.get("new_key_id", "")).strip()
    if not new_key_id:
        return JSONResponse({"error": "new_key_id is required"}, status_code=400)

    try:
        await request.app.state.oauth_manager.rename(channel_id, key_id, new_key_id)
    except ValueError as exc:
        message = str(exc)
        lowered = message.lower()
        if "not found" in lowered:
            status_code = 404
        elif "already exists" in lowered:
            status_code = 409
        else:
            status_code = 400
        return JSONResponse({"error": message}, status_code=status_code)
    await _sync_provider_api_key_rename(request.app, channel_id, key_id, new_key_id)
    return {"message": "Account renamed", "old_key_id": key_id, "new_key_id": new_key_id}


@router.post("/v1/oauth/copy-provider", dependencies=[Depends(verify_admin_api_key)])
async def copy_provider_oauth_state(request: Request):
    """复制 OAuth state：把 source_provider 下所有账号的 OAuth state 复制到 target_provider 下。"""
    body = await request.json()
    source_provider = _require_provider_name(body.get("source_provider"))
    target_provider = _require_provider_name(body.get("target_provider"))
    if not source_provider:
        return JSONResponse({"error": "source_provider is required"}, status_code=400)
    if not target_provider:
        return JSONResponse({"error": "target_provider is required"}, status_code=400)

    await request.app.state.oauth_manager.copy_channel_state(source_provider, target_provider)
    return {
        "message": "OAuth state copied",
        "source_provider": source_provider,
        "target_provider": target_provider,
    }


@router.delete("/v1/oauth/accounts/{key_id}", dependencies=[Depends(verify_admin_api_key)])
async def remove_account(key_id: str, request: Request, provider: str):
    """移除已导入的 OAuth 账号。"""
    channel_id = _require_provider_name(provider)
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)
    await request.app.state.oauth_manager.remove(channel_id, key_id)
    return {"message": "Account removed"}


@router.get("/v1/oauth/export", dependencies=[Depends(verify_admin_api_key)])
async def export_credentials(provider: str, request: Request):
    """导出指定渠道的所有 OAuth 凭证（含 refresh_token，敏感操作）。"""
    channel_id = _require_provider_name(provider)
    if not channel_id:
        return JSONResponse({"error": "provider is required"}, status_code=400)
    accounts = request.app.state.oauth_manager.list_accounts(channel_id=channel_id, include_tokens=True)
    if not accounts:
        return JSONResponse({"error": "No accounts found"}, status_code=404)

    export_data = []
    for key_id, cred in accounts.items():
        export_data.append({
            "key_id": key_id,
            "type": cred.get("type"),
            "email": cred.get("email"),
            "refresh_token": cred.get("refresh_token"),
            "access_token": cred.get("access_token"),
            "expires_at": cred.get("expires_at"),
            "status": cred.get("status"),
        })
    return {"provider": channel_id, "accounts": export_data}
