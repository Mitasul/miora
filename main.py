import gc
import os
import json
import asyncio
try:
    import tomllib
except ModuleNotFoundError:
    import tomli as tomllib  # Python < 3.11 fallback
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from starlette.responses import Response

from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi import FastAPI, HTTPException, Request

from core.log_config import logger
from routes import api_router
from routes.oauth import router as oauth_router
from core.env import env_bool
from core.log_config import apply_backend_log_preferences
from core.watchdog import EventLoopBlockWatchdog as LightWatchdog
from core.utils import parse_rate_limit, ThreadSafeCircularList, ApiKeyRateLimitRegistry
from core.utils import is_local_api_key
from core.block_watchdog import EventLoopBlockWatchdog
from core.client_manager import ClientManager
from core.channel_manager import ChannelManager
from core.routing import set_debug_mode as set_routing_debug_mode
from core.quota.runtime import QuotaRegistry
from core.handler import (
    ModelRequestHandler,
    set_debug_mode as set_handler_debug_mode,
)
from core.middleware import StatsMiddleware, request_info, get_api_key
from core.error_response import create_error_response, openai_error_response

from utils import safe_get, load_config

from db import DISABLE_DATABASE, RequestStat, RequestPayload, DB_TYPE, async_session_scope
from core.stats import (
    create_tables,
    update_paid_api_keys_states,
    update_channel_stats,
)
from core.plugins import get_plugin_manager

DEFAULT_TIMEOUT = int(os.getenv("TIMEOUT", 600))
# 修改原因：SSE 流式响应在上游长时间思考/检索/排队时需要应用层心跳，不能依赖 TCP/Nginx keepalive。
# 修改方式：为 keepalive_interval 提供可环境变量覆盖的合理默认值，配置文件仍可按全局/渠道/模型覆盖。
# 目的：默认每 15 秒向下游发送 SSE 注释帧，避免客户端或中间代理因空闲无字节而断开。
DEFAULT_KEEPALIVE_INTERVAL = int(os.getenv("KEEPALIVE_INTERVAL", 15))
DEFAULT_STREAM_HEADER_TIMEOUT = int(os.getenv("STREAM_HEADER_TIMEOUT", 60))
# DEBUG 环境变量支持 true/false/1/0/yes/no
is_debug = env_bool("DEBUG", False)
logger.info("DISABLE_DATABASE: %s", DISABLE_DATABASE)

# 从 pyproject.toml 读取版本号
try:
    with open('pyproject.toml', 'rb') as f:
        data = tomllib.load(f)
        VERSION = data['project']['version']
except Exception:
    VERSION = 'unknown'
logger.info("VERSION: %s", VERSION)

def init_preference(all_config, preference_key, default_timeout=DEFAULT_TIMEOUT, alias_keys=()):
    # 存储超时配置（支持全局与单渠道覆盖，兼容直接填数值或按模型名的字典，以及别名键如 header_timeout）
    preference_dict = {"default": default_timeout}
    preferences = safe_get(all_config, "preferences", default={})
    providers = safe_get(all_config, "providers", default=[])
    keys_to_check = (preference_key,) + tuple(alias_keys or ())
    if isinstance(preferences, dict) and preferences:
        raw_global = None
        for k in keys_to_check:
            if preferences.get(k) is not None:
                raw_global = preferences.get(k)
                break
        if isinstance(raw_global, (int, float)) and not isinstance(raw_global, bool):
            preference_dict["default"] = raw_global
        elif isinstance(raw_global, dict):
            for model_name, timeout_value in raw_global.items():
                preference_dict[model_name] = timeout_value

    result = defaultdict(lambda: defaultdict(lambda: default_timeout))
    for provider in providers:
        if not isinstance(provider, dict) or "provider" not in provider:
            continue
        prov_prefs = safe_get(provider, "preferences", default={})
        if not isinstance(prov_prefs, dict):
            continue
        raw_prov = None
        for k in keys_to_check:
            if prov_prefs.get(k) is not None:
                raw_prov = prov_prefs.get(k)
                break
        if isinstance(raw_prov, (int, float)) and not isinstance(raw_prov, bool):
            result[provider["provider"]]["default"] = raw_prov
        elif isinstance(raw_prov, dict):
            for model_name, timeout_value in raw_prov.items():
                result[provider["provider"]][model_name] = timeout_value

    result["global"] = preference_dict
    return result

# ---- 数据库维护定时任务与压缩闸门（由 core.db_maintenance 实现并重导出以保持兼容） ----
from core.db_maintenance import (
    _db_ready,
    _do_compact_db,
    _last_compact_date,
    cleanup_expired_logs,
    cleanup_expired_raw_data,
    db_compact_loop,
    db_ready,
)


def _register_oauth_providers_from_registry(oauth_manager) -> None:
    """从渠道注册表统一注册 OAuth provider。"""
    # 修改原因：OAuth provider 注册不能继续写在 main.py 的固定渠道清单里，否则内置渠道和插件渠道会走两套路径。
    # 修改方式：遍历 registry 中所有 ChannelDefinition，发现 oauth_provider 后按 channel_id 注册到 OAuthManager。
    # 目的：让 register_channel 成为 OAuth provider 声明的唯一入口，并支持插件在加载后自动加入 OAuthManager。
    from core.channels.registry import get_all_channels

    for channel_id, channel_def in get_all_channels().items():
        oauth_provider = channel_def.oauth_provider
        if oauth_provider is None:
            continue
        bind_oauth_manager = getattr(oauth_provider, "set_oauth_manager", None)
        if callable(bind_oauth_manager):
            # 修改原因：Codex 的被动额度采集仍需要共享 OAuthManager 执行 update_quota，旧硬编码入口移除后必须保留这个绑定点。
            # 修改方式：provider 若声明 set_oauth_manager 钩子，就在通用扫描注册前注入当前 OAuthManager。
            # 目的：保留渠道内部必要副作用，同时不把具体渠道名称重新写回 main.py。
            bind_oauth_manager(oauth_manager)
        oauth_manager.register_provider(channel_id, oauth_provider)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # gen2 GC 调优：降低触发频率但不完全禁用
    # 默认 (700,10,10) 导致 gen2 频繁触发 stop-the-world 20~30s
    # 改为 (700,50,50)：gen2 触发频率降 5 倍，减少卡顿但仍能回收循环引用
    gc.set_threshold(700, 50, 50)
    logger.info(f"[GC] Tuned thresholds={gc.get_threshold()}")

    # 启动时的代码
    # 设置各模块的调试模式
    set_routing_debug_mode(is_debug)
    set_handler_debug_mode(is_debug)
    app.state.version = VERSION
    app.state.started_at = datetime.now(timezone.utc)
    app.state.admin_initialized = False
    app.state.needs_setup = True
    app.state.startup_completed = False
    
    # 启动定时清理任务
    cleanup_task = None
    logs_cleanup_task = None
    compact_task = None
    block_watchdog = None
    if not DISABLE_DATABASE:
        try:
            await create_tables()
        except Exception as e:
            # 让云平台的日志里更直观地看到启动失败原因
            logger.exception("Database init failed during startup: %s", e)
            raise

        cleanup_task = asyncio.create_task(cleanup_expired_raw_data())
        logger.info("Started raw data cleanup background task")
        if (DB_TYPE or "sqlite").lower() == "sqlite":
            compact_task = asyncio.create_task(db_compact_loop(app))
            logger.info("Started db compact background task")

    if app and not hasattr(app.state, 'config'):
        # logger.warning("Config not found, attempting to reload")
        app.state.config, app.state.api_keys_db, app.state.api_list = await load_config(app)
        # from ruamel.yaml.timestamp import TimeStamp
        # def json_default(obj):
        #     if isinstance(obj, TimeStamp):
        #         return obj.isoformat()
        #     raise TypeError
        # print("app.state.config", json.dumps(app.state.config, indent=4, ensure_ascii=False, default=json_default))

        if app.state.api_list:
            # 使用智能 Registry，自动按需创建限流器
            app.state.user_api_keys_rate_limit = ApiKeyRateLimitRegistry(
                config_getter=lambda: app.state.config,
                api_list_getter=lambda: app.state.api_list
            )
            # 预初始化现有 key 的限流器
            for api_index, api_key in enumerate(app.state.api_list):
                app.state.user_api_keys_rate_limit[api_key] = ThreadSafeCircularList(
                    [api_key],
                    safe_get(app.state.config, 'api_keys', api_index, "preferences", "rate_limit", default={"default": "999999/min"}),
                    "round_robin"
                )
        app.state.global_rate_limit = parse_rate_limit(safe_get(app.state.config, "preferences", "rate_limit", default="999999/min"))

        apply_backend_log_preferences((app.state.config or {}).get("preferences") or {})

        # 如果没有任何 API key，则标记需要初始化并允许服务启动（用于 /setup 初始化向导）
        if not app.state.api_keys_db or not app.state.api_list:
            app.state.needs_setup = True
            app.state.admin_api_key = []
        else:
            from core.auth import list_admin_api_keys
            app.state.admin_api_key = list_admin_api_keys(app.state.api_keys_db)
            if not app.state.admin_api_key:
                logger.warning("No API key with role='admin' configured in api_keys; admin API key list remains empty.")

        app.state.provider_timeouts = init_preference(app.state.config, "model_timeout", DEFAULT_TIMEOUT)
        app.state.keepalive_interval = init_preference(app.state.config, "keepalive_interval", DEFAULT_KEEPALIVE_INTERVAL)
        app.state.stream_header_timeouts = init_preference(
            app.state.config, "stream_header_timeout", DEFAULT_STREAM_HEADER_TIMEOUT, alias_keys=("header_timeout",)
        )
        # 初始化 models_list（用于存储从其他 API Key 引用的模型列表）
        app.state.models_list = {}
        # pprint(dict(app.state.provider_timeouts))
        # pprint(dict(app.state.keepalive_interval))
        # print("app.state.provider_timeouts", app.state.provider_timeouts)
        # print("app.state.keepalive_interval", app.state.keepalive_interval)
        if not DISABLE_DATABASE:
            app.state.paid_api_keys_states = {}
            for paid_key in app.state.api_list:
                await update_paid_api_keys_states(app, paid_key)

        # 修改原因：Phase 2 统一配额系统需要在启动时读取 api.yaml 中的 quota 配置，旧 credits 状态仍继续保留。
        # 修改方式：在 paid_api_keys_states 初始化之后创建 QuotaRegistry，并用当前 app.state.config 构建运行时计数器。
        # 目的：让后续中间件、请求处理器和统计写入都能通过 app.state.quota_registry 使用统一配额能力。
        app.state.quota_registry = QuotaRegistry()
        app.state.quota_registry.init_from_config(app.state.config)

        # 启动日志行自动清理任务（依赖 config.preferences）
        try:
            logs_cleanup_task = asyncio.create_task(cleanup_expired_logs(app))
            logger.info("Started logs retention cleanup background task")
        except Exception as e:
            logger.error(f"Failed to start logs retention cleanup task: {e}")

    from core.initialization import refresh_initialization
    try:
        await refresh_initialization(app, force=True, repair_secret=True)
    except Exception:
        app.state.admin_initialized = False
        app.state.needs_setup = True
        logger.exception("Administrator initialization failed; protected APIs remain disabled")

    if app and not hasattr(app.state, 'client_manager'):

        default_config = {
            "headers": {
                "User-Agent": "Miora",
                "Accept": "*/*",
                "Accept-Encoding": "identity",
            },
            "verify": True,
            "follow_redirects": False
        }

        # 初始化客户端管理器（增加连接池以支持长时间请求）
        app.state.client_manager = ClientManager(pool_size=300, max_keepalive_connections=100)
        await app.state.client_manager.init(default_config)

    if app and not hasattr(app.state, 'oauth_manager'):
        # 修改原因：handler 解析 OAuth key_id 时需要访问共享的凭据管理器。
        # 修改方式：在 lifespan 启动期创建 OAuthManager 并加载 data/oauth_state.json。
        # 目的：让请求路径只做内存查找和必要刷新，不在每次请求重复读取文件。
        from core.oauth.manager import OAuthManager
        app.state.oauth_manager = OAuthManager()
        # 修改原因：OAuthManager.init 会把旧扁平 oauth_state.json 按 api.yaml 中的 provider name 自动迁移。
        # 修改方式：先注入 app.state.config getter，再执行 init，让迁移阶段能读取当前 providers 配置。
        # 目的：启动迁移可以把旧凭据放入正确渠道，而不是全部落入 _unmapped。
        app.state.oauth_manager.set_config_ref(lambda: app.state.config or {})
        await app.state.oauth_manager.init()
        # 修改原因：OAuth provider 注册已迁移到 ChannelDefinition.oauth_provider，main.py 不应再知道具体渠道模块。
        # 修改方式：启动时扫描 registry 中所有声明了 oauth_provider 的渠道，并统一注册到 OAuthManager。
        # 目的：消除 Codex、Claude Code、Gemini CLI 等渠道硬编码，让内置渠道和插件渠道共享注册路径。
        _register_oauth_providers_from_registry(app.state.oauth_manager)
        app.state.oauth_manager.start_proactive_refresh()


    if app and not hasattr(app.state, "channel_manager"):
        if app.state.config and 'preferences' in app.state.config:
            COOLDOWN_PERIOD = app.state.config['preferences'].get('cooldown_period', 300)
        else:
            COOLDOWN_PERIOD = 300

        app.state.channel_manager = ChannelManager(cooldown_period=COOLDOWN_PERIOD)

    if app and not hasattr(app.state, "error_triggers"):
        if app.state.config and 'preferences' in app.state.config:
            ERROR_TRIGGERS = app.state.config['preferences'].get('error_triggers', [])
        else:
            ERROR_TRIGGERS = []
        app.state.error_triggers = ERROR_TRIGGERS

    # 初始化插件系统（扫描 plugins/ 目录并加载所有插件）
    try:
        plugin_manager = get_plugin_manager()
        load_result = plugin_manager.load_all()
        total = sum(len(v) for v in load_result.values())
        enabled = sum(
            len([p for p in group if p.enabled])
            for group in load_result.values()
        )
        logger.info("Plugin system initialized: %d/%d plugins enabled", enabled, total)
        if hasattr(app.state, "oauth_manager"):
            # 修改原因：外置插件渠道通常在 plugin_manager.load_all() 时才调用 register_channel，早于此处的 OAuth 扫描看不到它们。
            # 修改方式：插件加载完成后再次扫描 registry；重复注册内置 provider 只会覆盖为同一个声明实例。
            # 目的：让插件 OAuth 渠道和内置 OAuth 渠道真正走同一条 registry 自动注册路径。
            _register_oauth_providers_from_registry(app.state.oauth_manager)
    except Exception as e:
        logger.error("Failed to initialize plugin system: %s", e)

    if app and not hasattr(app.state, "block_watchdog"):
        try:
            watchdog_settings = safe_get(app.state.config, "preferences", default={}) or {}
            block_watchdog = EventLoopBlockWatchdog.from_settings(watchdog_settings)
            await block_watchdog.start()
            app.state.block_watchdog = block_watchdog
        except Exception as e:
            logger.error(f"Failed to start thread dump watchdog: {e}")

    # 轻量事件循环监控（用于健康检查快照，与 block_watchdog 互补）
    if app and not hasattr(app.state, "event_loop_watchdog"):
        try:
            light_watchdog = LightWatchdog.from_env()
            await light_watchdog.start()
            app.state.event_loop_watchdog = light_watchdog
        except Exception as e:
            logger.error(f"Failed to start event loop watchdog: {e}")

    # 初始化全局 model_handler
    global model_handler
    if model_handler is None:
        model_handler = ModelRequestHandler(
            app=app,
            request_info_getter=request_info.get,
            update_channel_stats_func=update_channel_stats,
            default_timeout=DEFAULT_TIMEOUT,
        )

    # 恢复运行时自动禁用的 Key（从持久化快照）
    try:
        from core.utils import restore_auto_disabled
        restore_auto_disabled()
        logger.info("Restored auto-disabled keys from snapshot")
    except Exception as e:
        logger.debug(f"Failed to restore auto-disabled keys: {e}")

    # 启动一次性初始化 + 统一每日维护循环
    try:
        from core.default_prices import fetch_prices
        await fetch_prices()
    except Exception as e:
        logger.debug(f"Failed to fetch default prices: {e}")
    try:
        from routes.stats import warm_provider_activity
        asyncio.get_running_loop().create_task(warm_provider_activity())
    except Exception as e:
        logger.debug(f"Failed to schedule provider activity warm: {e}")

    async def daily_maintenance():
        """统一每日维护：价格库刷新 + 活跃度刷新"""
        while True:
            await asyncio.sleep(86400)
            try:
                from core.default_prices import fetch_prices
                await fetch_prices(force=True)
                logger.info("[daily_maintenance] Prices refreshed")
            except Exception as e:
                logger.warning(f"[daily_maintenance] Price refresh failed: {e}")
            try:
                from routes.stats import warm_provider_activity
                await warm_provider_activity()
                logger.info("[daily_maintenance] Provider activity refreshed")
            except Exception as e:
                logger.warning(f"[daily_maintenance] Activity refresh failed: {e}")

    daily_maintenance_task = asyncio.get_running_loop().create_task(daily_maintenance())

    # 定期 malloc_trim：强制 glibc 归还 free 了但没还给 OS 的内存
    # Python 大字符串（请求/响应体）释放后 pymalloc 标记为可用但 RSS 不降，
    # malloc_trim(0) 让 glibc 把空闲页还给 OS，降低 RSS
    try:
        import ctypes
        _libc = ctypes.CDLL("libc.so.6")
        _has_malloc_trim = hasattr(_libc, 'malloc_trim')
        if _has_malloc_trim:
            _libc.malloc_trim.argtypes = [ctypes.c_size_t]
            _libc.malloc_trim.restype = ctypes.c_int
        if hasattr(_libc, 'mallopt'):
            _libc.mallopt.argtypes = [ctypes.c_int, ctypes.c_int]
            _libc.mallopt.restype = ctypes.c_int
            _libc.mallopt(-3, 131072)  # M_MMAP_THRESHOLD = 128 KB (disable dynamic 32MB bump)
            _libc.mallopt(-1, 131072)  # M_TRIM_THRESHOLD = 128 KB
            _libc.mallopt(-8, 2)       # M_ARENA_MAX = 2
    except Exception:
        _libc = None
        _has_malloc_trim = False

    async def memory_maintenance():
        """每 5 分钟 malloc_trim + 凌晨 4 点 gen2 GC"""
        tick = 0
        while True:
            await asyncio.sleep(300)  # 5 分钟
            tick += 1

            # 当 RSS >= 450MB 或每 15 分钟（3 个 tick）或凌晨 4 点时，先做 gc.collect() 回收循环引用，再做 malloc_trim(0)
            now = datetime.now(timezone(timedelta(hours=8)))  # CST
            rss_mb = 0
            try:
                with open("/proc/self/statm", "r") as _sf:
                    rss_mb = (int(_sf.read().split()[1]) * 4096) // (1024 * 1024)
            except Exception:
                pass
            if rss_mb >= 450 or tick % 3 == 0 or (now.hour == 4 and now.minute < 5):
                try:
                    before = gc.get_count()
                    collected = gc.collect()
                    after = gc.get_count()
                    if collected > 0 or (now.hour == 4 and now.minute < 5):
                        logger.info(f"[memory_maintenance] gc.collect() done (rss={rss_mb}MB): freed {collected} objects, counts {before} -> {after}")
                except Exception as e:
                    logger.warning(f"[memory_maintenance] gc.collect() failed: {e}")

            # malloc_trim 每轮都做
            if _has_malloc_trim:
                try:
                    _libc.malloc_trim(0)
                    if tick % 12 == 1:  # 每小时日志一次
                        logger.info(f"[memory_maintenance] malloc_trim(0) executed (rss={rss_mb}MB)")
                except Exception as e:
                    logger.warning(f"[memory_maintenance] malloc_trim failed: {e}")

    memory_maintenance_task = asyncio.get_running_loop().create_task(memory_maintenance())

    # 启动完成，删除热重载标记文件（通知 monitor 服务已恢复）
    _reload_marker = os.path.join(os.path.dirname(__file__), 'data', '.reloading')
    try:
        os.remove(_reload_marker)
    except FileNotFoundError:
        pass

    app.state.startup_completed = True
    yield
    # 关闭时的代码
    # 写热重载标记文件（通知 monitor 跳过检查）
    try:
        os.makedirs(os.path.dirname(_reload_marker), exist_ok=True)
        with open(_reload_marker, 'w') as f:
            f.write(str(os.getpid()))
        logger.info("[lifespan] Wrote .reloading marker for health monitor")
    except Exception:
        pass

    # 取消后台周期任务
    for bg_task in (cleanup_task, logs_cleanup_task, compact_task, daily_maintenance_task, memory_maintenance_task):
        if bg_task:
            bg_task.cancel()
            try:
                await bg_task
            except asyncio.CancelledError:
                pass
    
    app.state.startup_completed = False
    if hasattr(app.state, 'oauth_manager'):
        app.state.oauth_manager.stop_proactive_refresh()
    if hasattr(app.state, 'block_watchdog'):
        try:
            await app.state.block_watchdog.stop()
        except Exception as e:
            logger.error(f"Failed to stop thread dump watchdog: {e}")
        finally:
            delattr(app.state, 'block_watchdog')

    if hasattr(app.state, 'event_loop_watchdog'):
        try:
            await app.state.event_loop_watchdog.stop()
        except Exception as e:
            logger.error(f"Failed to stop event loop watchdog: {e}")
        finally:
            delattr(app.state, 'event_loop_watchdog')

    # await app.state.client.aclose()
    if hasattr(app.state, 'client_manager'):
        await app.state.client_manager.close()

    # 关闭 file_utils 的共享 HTTP 客户端
    try:
        from core.file_utils import close_shared_fetch_client
        await close_shared_fetch_client()
    except Exception as e:
        logger.error(f"Failed to close shared fetch client: {e}")

app = FastAPI(lifespan=lifespan, debug=is_debug)
app.include_router(api_router)
app.include_router(oauth_router)

# 修改原因：客户端（如新版 Codex CLI）需要直连 Zoaholic 的 Responses WebSocket mode。
# 修改方式：注册 /v1/responses 的 WS 端点，协议与 OpenAI 官方一致，内部复用 handler 调度与统计链路。
# 目的：提供客户端→网关→上游的完整 WS 透传路径，与 HTTP 入口并存互不影响。
from core.dialects.openai_responses_ws import register_ws_endpoint
register_ws_endpoint(app)


def generate_markdown_docs():
    openapi_schema = app.openapi()

    markdown = f"# {openapi_schema['info']['title']}\n\n"
    markdown += f"Version: {openapi_schema['info']['version']}\n\n"
    markdown += f"{openapi_schema['info'].get('description', '')}\n\n"

    markdown += "## API Endpoints\n\n"

    paths = openapi_schema['paths']
    for path, path_info in paths.items():
        for method, operation in path_info.items():
            markdown += f"### {method.upper()} {path}\n\n"
            markdown += f"{operation.get('summary', '')}\n\n"
            markdown += f"{operation.get('description', '')}\n\n"

            if 'parameters' in operation:
                markdown += "Parameters:\n"
                for param in operation['parameters']:
                    markdown += f"- {param['name']} ({param['in']}): {param.get('description', '')}\n"

            markdown += "\n---\n\n"

    return markdown

@app.get("/docs/markdown")
async def get_markdown_docs():
    markdown = generate_markdown_docs()
    return Response(
        content=markdown,
        media_type="text/markdown"
    )

@app.get("/-/health")
async def health_check():
    """轻量级健康探针，用于进程管理器判断存活状态"""
    return {"status": "ok", "timestamp": datetime.now(timezone.utc).isoformat()}

# 自定义 RequestValidationError 处理已移除，如需可在单独模块中实现

@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    if exc.status_code == 404:
        logger.error(f"404 Error: {exc.detail} path={request.url.path}")
    if isinstance(exc.detail, dict) and exc.detail.get("type") == "ip_blocked":
        # 修改原因：IP 黑名单命中需要返回需求指定的 error.type，而默认 403 会变成 permission_denied_error。
        # 修改方式：当依赖鉴权抛出的 detail 带有 type=ip_blocked 时，显式传入 error_type。
        # 目的：让中间件路径和 FastAPI Depends 路径都返回 {"error":{"message":"Access denied","type":"ip_blocked"}}。
        return create_error_response(
            message=str(exc.detail.get("message") or "Access denied"),
            status_code=exc.status_code,
            error_type="ip_blocked",
        )
    return openai_error_response(message=str(exc.detail), status_code=exc.status_code)


# 配置 CORS 中间件（可通过 CORS_ALLOW_ORIGINS 配置逗号分隔的允许来源白名单）
_raw_cors_origins = os.getenv("CORS_ALLOW_ORIGINS", "*").strip()
CORS_ALLOW_ORIGINS = [item.strip() for item in _raw_cors_origins.split(",") if item.strip()] or ["*"]
CORS_ALLOW_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
CORS_ALLOW_HEADERS = [
    "Authorization",
    "Content-Type",
    "Accept",
    "Origin",
    "X-Requested-With",
    "x-api-key",
    "x-goog-api-key",
    "anthropic-version",
    "anthropic-beta",
    "OpenAI-Beta",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOW_ORIGINS,
    allow_credentials=False,
    allow_methods=CORS_ALLOW_METHODS,
    allow_headers=CORS_ALLOW_HEADERS,
)

app.add_middleware(StatsMiddleware, debug=is_debug)

DEFAULT_CONTENT_SECURITY_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https: http:; "
    "font-src 'self' data:; "
    "connect-src 'self' ws: wss: https: http:; "
    "media-src 'self' data: blob: https: http:; "
    "frame-src 'none'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "frame-ancestors 'none'"
)


@app.middleware("http")
async def ensure_config(request: Request, call_next):
    # 避免在 /v1 请求内进行自调用，防止递归卡死
    if not request.url.path.startswith("/v1"):
        if app and app.state.api_keys_db and not hasattr(app.state, "models_list"):
            app.state.models_list = {}
            for item in app.state.api_keys_db:
                api_key_model_list = item.get("model", [])
                for provider_rule in api_key_model_list:
                    provider_name = provider_rule.split("/")[0]
                    if is_local_api_key(provider_name) and provider_name in app.state.api_list:
                        models_list = []
                        try:
                            headers = {
                                "Authorization": f"Bearer {provider_name}"
                            }
                            port = int(os.getenv("PORT", "8000"))
                            base_url = f"http://127.0.0.1:{port}/v1/models"
                            async with app.state.client_manager.get_client(base_url) as client:
                                response = await client.get(base_url, headers=headers)
                                if response.status_code == 200:
                                    models_data = response.json()
                                    for model in models_data.get("data", []):
                                        models_list.append(model["id"])
                        except Exception as e:
                            if str(e):
                                logger.error(f"获取模型列表失败: {str(e)}")
                        app.state.models_list[provider_name] = models_list

    response = await call_next(request)
    response.headers.setdefault("Content-Security-Policy", DEFAULT_CONTENT_SECURITY_POLICY)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    return response


# ModelRequestHandler 实例，将在应用生命周期中初始化
model_handler: Optional[ModelRequestHandler] = None



# SPA 前端路由 fallback - 所有未匹配的前端路由都返回 index.html
from fastapi.responses import FileResponse

STATIC_ROOT = Path("./static").resolve()
SPA_ROUTES = ["/channels", "/playground", "/plugins", "/admin", "/settings", "/logs", "/backend-logs", "/workspace", "/login", "/setup"]
HTML_NO_CACHE_HEADERS = {"Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0"}
ASSET_CACHE_HEADERS = {"Cache-Control": "public, max-age=31536000, immutable"}


class CachedStaticFiles(StaticFiles):
    """Keep PR #33's immutable asset caching with StaticFiles path/range handling."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.status_code in (200, 206, 304):
            response.headers.update(ASSET_CACHE_HEADERS)
        return response


# Mount safe asset handlers before the fallback, without losing cache headers.
for asset_directory in ("assets", "icons"):
    directory = STATIC_ROOT / asset_directory
    if directory.is_dir() and directory.resolve().is_relative_to(STATIC_ROOT):
        handler = CachedStaticFiles if asset_directory == "assets" else StaticFiles
        app.mount(f"/{asset_directory}", handler(directory=directory), name=asset_directory)


@app.get("/{path:path}")
async def spa_fallback(path: str):
    if path.startswith("/") or "\\" in path or "\x00" in path or ".." in path.split("/"):
        raise HTTPException(status_code=404, detail="Not found")
    try:
        static_file = (STATIC_ROOT / path).resolve()
        index_html = (STATIC_ROOT / "index.html").resolve()
        if not static_file.is_relative_to(STATIC_ROOT) or not index_html.is_relative_to(STATIC_ROOT):
            raise ValueError("Path escapes static root")
    except (OSError, RuntimeError, ValueError):
        raise HTTPException(status_code=404, detail="Not found") from None

    # 检查是否是前端 SPA 路由
    if path == "" or any(path.startswith(route.lstrip("/")) for route in SPA_ROUTES):
        if index_html.is_file():
            return FileResponse(index_html, headers=HTML_NO_CACHE_HEADERS)
        # 未构建前端时，不要 500；提示用户如何生成
        return JSONResponse(
            status_code=404,
            content={
                "detail": "Frontend is not built. Run `cd frontend && npm install && npm run build` or deploy via Docker image.",
            },
        )

    # 尝试返回静态文件
    if static_file.is_file():
        if static_file.suffix == ".html":
            return FileResponse(static_file, headers=HTML_NO_CACHE_HEADERS)
        # 保留 PR 的其他前端资源缓存行为。
        if "/assets/" in path or path.endswith((".js", ".css", ".woff2", ".woff", ".ttf")):
            return FileResponse(static_file, headers=ASSET_CACHE_HEADERS)
        return FileResponse(static_file)

    # 默认返回 index.html（若存在）
    if index_html.is_file():
        return FileResponse(index_html, headers=HTML_NO_CACHE_HEADERS)

    return JSONResponse(
        status_code=404,
        content={
            "detail": "Frontend is not built.",
        },
    )

if __name__ == '__main__':
    import uvicorn
    PORT = int(os.getenv("PORT", "8000"))
    RELOAD = os.getenv("RELOAD", "false").lower() in ("true", "1", "yes")
    
    uvicorn_config = {
        "host": "0.0.0.0",
        "port": PORT,
        "proxy_headers": True,
        "forwarded_allow_ips": os.getenv("FORWARDED_ALLOW_IPS", "127.0.0.1"),
        # 修改原因：/v1/responses 新增 WebSocket 透传端点，原配置 ws="none" 会让 WS 握手落到 SPA fallback 返回 HTML。
        # 修改方式：启用 websockets 实现（依赖已存在）。
        # 目的：让客户端 WS 连接正常完成 101 升级。
        "ws": "websockets",
        # "log_level": "warning"
    }
    
    if RELOAD:
        uvicorn_config.update({
            "reload": True,
            "reload_dirs": ["./"],
            "reload_includes": ["*.py", "api.yaml"],
            "reload_excludes": ["./data"],
        })
        uvicorn.run("main:app", **uvicorn_config)
    else:
        uvicorn.run(app, **uvicorn_config)
