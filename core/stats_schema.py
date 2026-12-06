"""
数据库统计表结构、索引定义与启动迁移模块。

由 core.stats 统一重新导出，以保持所有外部导入和 monkeypatch 路径兼容。
"""

import sys
from typing import Dict

from sqlalchemy import inspect, text

from core.d1_client import format_d1_datetime  # noqa: F401
from core.log_config import logger
from db import AdminUser, AppConfig, Base, ChannelStat, RequestPayload, RequestStat

# Prompt Caching 新增列需要在各数据库的简易迁移中显式带 DEFAULT 0，避免旧表新增列后出现 NULL。
PROMPT_CACHE_STAT_COLUMNS = {"cached_tokens", "cache_creation_tokens"}

REQUEST_STATS_TS_PROVIDER_MODEL_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_request_stats_ts_provider_model "
    "ON request_stats(timestamp DESC, provider, model)"
)
REQUEST_STATS_MODEL_TIMESTAMP_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_request_stats_model_timestamp "
    "ON request_stats(model, timestamp)"
)
REQUEST_STATS_REQUEST_ID_TOKEN_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_request_stats_request_id_tokens "
    "ON request_stats(request_id, prompt_tokens, completion_tokens, total_tokens)"
)
CHANNEL_STATS_PROVIDER_MODEL_TIMESTAMP_SUCCESS_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_channel_stats_provider_model_timestamp_success "
    "ON channel_stats(provider, model, timestamp, success)"
)
CHANNEL_STATS_PROVIDER_TIMESTAMP_KEY_SUCCESS_REQUEST_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_channel_stats_provider_timestamp_key_success_request "
    "ON channel_stats(provider, timestamp, provider_api_key, success, request_id)"
)
REQUEST_STATS_DASHBOARD_COVER_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_request_stats_dashboard_cover "
    "ON request_stats(timestamp DESC, success, model, provider, api_key, api_key_name, api_key_group, "
    "prompt_tokens, completion_tokens, total_tokens, cached_tokens, cache_creation_tokens, "
    "process_time, first_response_time, prompt_price, completion_price)"
)
REQUEST_STATS_TS_ENDPOINT_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_request_stats_ts_endpoint "
    "ON request_stats(timestamp DESC, endpoint)"
)
CHANNEL_STATS_TS_PROVIDER_SUCCESS_INDEX_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_channel_stats_ts_provider_success "
    "ON channel_stats(timestamp DESC, provider, success)"
)
STATS_PERFORMANCE_INDEX_SQLS = (
    REQUEST_STATS_TS_PROVIDER_MODEL_INDEX_SQL,
    REQUEST_STATS_MODEL_TIMESTAMP_INDEX_SQL,
    REQUEST_STATS_REQUEST_ID_TOKEN_INDEX_SQL,
    REQUEST_STATS_DASHBOARD_COVER_INDEX_SQL,
    REQUEST_STATS_TS_ENDPOINT_INDEX_SQL,
    CHANNEL_STATS_PROVIDER_MODEL_TIMESTAMP_SUCCESS_INDEX_SQL,
    CHANNEL_STATS_PROVIDER_TIMESTAMP_KEY_SUCCESS_REQUEST_INDEX_SQL,
    CHANNEL_STATS_TS_PROVIDER_SUCCESS_INDEX_SQL,
)
D1_TEXT_STAT_COLUMNS = {"upstream_response_headers"}


def _stats_facade():
    return sys.modules["core.stats"]


def _get_default_sql(default):
    """生成列默认值的 SQL 片段"""
    if default is None:
        return ""
    if isinstance(default.arg, bool):
        return f" DEFAULT {str(default.arg).upper()}"
    if isinstance(default.arg, (int, float)):
        return f" DEFAULT {default.arg}"
    if isinstance(default.arg, str):
        return f" DEFAULT '{default.arg}'"
    return ""


async def _create_tables_d1():
    """D1 模式下创建表结构（SQLite 兼容 SQL）。"""
    from db import d1_client
    if d1_client is None:
        raise RuntimeError("D1 client is not initialized")

    create_sqls = [
        """
        CREATE TABLE IF NOT EXISTS request_stats (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT,
            endpoint TEXT,
            client_ip TEXT,
            process_time REAL,
            first_response_time REAL,
            content_start_time REAL,
            provider TEXT,
            model TEXT,
            api_key TEXT,
            success INTEGER DEFAULT 0,
            status_code INTEGER,
            is_flagged INTEGER DEFAULT 0,
            text TEXT,
            prompt_tokens INTEGER DEFAULT 0,
            completion_tokens INTEGER DEFAULT 0,
            total_tokens INTEGER DEFAULT 0,
            cached_tokens INTEGER DEFAULT 0,
            cache_creation_tokens INTEGER DEFAULT 0,
            prompt_price REAL DEFAULT 0.0,
            completion_price REAL DEFAULT 0.0,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
            provider_id TEXT,
            provider_key_index INTEGER,
            api_key_name TEXT,
            api_key_group TEXT,
            retry_count INTEGER DEFAULT 0,
            retry_path TEXT,
            request_headers TEXT,
            request_body TEXT,
            upstream_request_headers TEXT,
            upstream_request_body TEXT,
            upstream_response_headers TEXT,
            upstream_response_body TEXT,
            response_body TEXT,
            raw_data_expires_at DATETIME
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS request_payloads (
            request_id TEXT PRIMARY KEY,
            request_headers TEXT,
            request_body TEXT,
            upstream_request_headers TEXT,
            upstream_request_body TEXT,
            upstream_response_headers TEXT,
            upstream_response_body TEXT,
            response_body TEXT,
            retry_path TEXT,
            raw_data_expires_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS channel_stats (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT,
            provider TEXT,
            model TEXT,
            api_key TEXT,
            provider_api_key TEXT,
            success INTEGER DEFAULT 0,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS admin_user (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            jwt_secret TEXT
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS app_config (
            id INTEGER PRIMARY KEY,
            config_json TEXT,
            config_yaml TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """,
    ]

    index_sqls = [
        "CREATE INDEX IF NOT EXISTS idx_request_stats_provider ON request_stats(provider)",
        "CREATE INDEX IF NOT EXISTS idx_request_stats_model ON request_stats(model)",
        "CREATE INDEX IF NOT EXISTS idx_request_stats_api_key ON request_stats(api_key)",
        "CREATE INDEX IF NOT EXISTS idx_request_stats_success ON request_stats(success)",
        "CREATE INDEX IF NOT EXISTS idx_request_stats_status_code ON request_stats(status_code)",
        "CREATE INDEX IF NOT EXISTS idx_request_stats_timestamp ON request_stats(timestamp)",
        "CREATE INDEX IF NOT EXISTS idx_request_payloads_expires_at ON request_payloads(raw_data_expires_at)",
        "CREATE INDEX IF NOT EXISTS idx_request_payloads_created_at ON request_payloads(created_at)",
        *STATS_PERFORMANCE_INDEX_SQLS,
        "CREATE INDEX IF NOT EXISTS idx_channel_stats_provider ON channel_stats(provider)",
        "CREATE INDEX IF NOT EXISTS idx_channel_stats_model ON channel_stats(model)",
        "CREATE INDEX IF NOT EXISTS idx_channel_stats_provider_api_key ON channel_stats(provider_api_key)",
        "CREATE INDEX IF NOT EXISTS idx_channel_stats_timestamp ON channel_stats(timestamp)",
        "CREATE INDEX IF NOT EXISTS idx_channel_stats_cover ON channel_stats(timestamp, provider, model, success)",
        "CREATE INDEX IF NOT EXISTS idx_admin_user_username ON admin_user(username)",
        "CREATE INDEX IF NOT EXISTS idx_app_config_updated_at ON app_config(updated_at)",
    ]

    for sql in create_sqls + index_sqls:
        await d1_client.execute(sql)

    existing_columns = {
        row.get("name")
        for row in await d1_client.query_all("PRAGMA table_info(request_stats)")
        if row.get("name")
    }
    for column_name in PROMPT_CACHE_STAT_COLUMNS:
        if column_name not in existing_columns:
            await d1_client.execute(
                f"ALTER TABLE request_stats ADD COLUMN {column_name} INTEGER DEFAULT 0"
            )
            existing_columns.add(column_name)
            logger.info("Added D1 request_stats column '%s' for Prompt Caching stats.", column_name)

    for column_name in D1_TEXT_STAT_COLUMNS:
        if column_name not in existing_columns:
            await d1_client.execute(
                f"ALTER TABLE request_stats ADD COLUMN {column_name} TEXT"
            )
            existing_columns.add(column_name)
            logger.info("Added D1 request_stats text column '%s'.", column_name)


async def create_tables():
    """创建数据库表并执行简易列迁移与性能索引迁移。"""
    facade = _stats_facade()
    if facade.DISABLE_DATABASE:
        return
    db_type = (facade.DB_TYPE or "sqlite").lower()
    if db_type == "d1":
        await facade._create_tables_d1()
        return

    db_engine = facade.db_engine
    needs_sqlite_vacuum = False
    async with db_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        if db_type == "sqlite":
            current_av = (await conn.execute(text("PRAGMA auto_vacuum"))).scalar()
            if current_av != 2:
                await conn.execute(text("PRAGMA auto_vacuum = INCREMENTAL"))
                needs_sqlite_vacuum = True

        if db_type in ["sqlite", "postgres", "mysql", "d1"]:
            def check_and_add_columns(connection):
                inspector = inspect(connection)
                preparer = connection.dialect.identifier_preparer
                for table in [RequestStat, RequestPayload, ChannelStat, AppConfig, AdminUser]:
                    table_name = table.__tablename__
                    existing_columns = {col['name'] for col in inspector.get_columns(table_name)}

                    for column_name, column in table.__table__.columns.items():
                        if column_name not in existing_columns:
                            col_type = column.type.compile(connection.dialect)
                            if table_name == "request_stats" and column_name in PROMPT_CACHE_STAT_COLUMNS:
                                default = " DEFAULT 0"
                            else:
                                default = _get_default_sql(column.default) if db_type == "sqlite" else ""

                            qt = preparer.quote(table_name)
                            qc = preparer.quote(column_name)
                            connection.execute(
                                text(f'ALTER TABLE {qt} ADD COLUMN {qc} {col_type}{default}')
                            )
                            logger.info(
                                f"Added column '{column_name}' ({col_type}) to table '{table_name}'."
                            )

            await conn.run_sync(check_and_add_columns)

            if db_type == "sqlite":
                for index_sql in STATS_PERFORMANCE_INDEX_SQLS:
                    await conn.execute(text(index_sql))
            elif db_type == "postgres":
                for index_sql in STATS_PERFORMANCE_INDEX_SQLS:
                    try:
                        async with conn.begin_nested():
                            await conn.execute(text(index_sql))
                    except Exception as idx_err:
                        logger.debug(f"Skipped PostgreSQL index migration ({idx_err})")
            elif db_type == "mysql":
                _mysql_perf_indexes = (
                    ("request_stats", "idx_request_stats_ts_provider_model", "CREATE INDEX idx_request_stats_ts_provider_model ON request_stats(timestamp, provider, model)"),
                    ("request_stats", "idx_request_stats_model_timestamp", "CREATE INDEX idx_request_stats_model_timestamp ON request_stats(model, timestamp)"),
                    ("request_stats", "idx_request_stats_request_id", "CREATE INDEX idx_request_stats_request_id ON request_stats(request_id)"),
                    ("request_stats", "idx_request_stats_ts_endpoint", "CREATE INDEX idx_request_stats_ts_endpoint ON request_stats(timestamp, endpoint)"),
                    ("channel_stats", "idx_channel_stats_provider_model_timestamp_success", "CREATE INDEX idx_channel_stats_provider_model_timestamp_success ON channel_stats(provider, model, timestamp, success)"),
                    ("channel_stats", "idx_channel_stats_provider_ts_key_success", "CREATE INDEX idx_channel_stats_provider_ts_key_success ON channel_stats(provider, timestamp, provider_api_key, success)"),
                    ("channel_stats", "idx_channel_stats_ts_provider_success", "CREATE INDEX idx_channel_stats_ts_provider_success ON channel_stats(timestamp, provider, success)"),
                )

                def _ensure_mysql_perf_indexes(connection):
                    insp = inspect(connection)
                    existing_by_table: Dict[str, set] = {}
                    for tbl, idx_name, create_sql in _mysql_perf_indexes:
                        if tbl not in existing_by_table:
                            try:
                                existing_by_table[tbl] = {ix.get("name") for ix in insp.get_indexes(tbl)}
                            except Exception:
                                existing_by_table[tbl] = set()
                        if idx_name not in existing_by_table[tbl]:
                            try:
                                connection.execute(text(create_sql))
                                existing_by_table[tbl].add(idx_name)
                            except Exception as idx_err:
                                logger.debug(f"Skipped MySQL index {idx_name}: {idx_err}")

                await conn.run_sync(_ensure_mysql_perf_indexes)

            if db_type == "mysql":
                _body_columns = [
                    ("request_stats", "request_body"),
                    ("request_stats", "upstream_request_body"),
                    ("request_stats", "upstream_response_body"),
                    ("request_stats", "response_body"),
                    ("request_payloads", "request_body"),
                    ("request_payloads", "upstream_request_body"),
                    ("request_payloads", "upstream_response_body"),
                    ("request_payloads", "response_body"),
                ]

                def _upgrade_text_to_mediumtext(connection):
                    insp = inspect(connection)
                    for tbl, col in _body_columns:
                        for col_info in insp.get_columns(tbl):
                            if col_info["name"] == col:
                                col_type_str = str(col_info["type"]).upper()
                                if col_type_str == "TEXT":
                                    connection.execute(
                                        text(f"ALTER TABLE `{tbl}` MODIFY COLUMN `{col}` MEDIUMTEXT")
                                    )
                                    logger.info(
                                        f"Upgraded column '{col}' in '{tbl}' from TEXT to MEDIUMTEXT."
                                    )
                                break

                await conn.run_sync(_upgrade_text_to_mediumtext)

    if needs_sqlite_vacuum:
        async with db_engine.connect() as vacuum_conn:
            autocommit_conn = await vacuum_conn.execution_options(isolation_level="AUTOCOMMIT")
            await autocommit_conn.execute(text("VACUUM"))
            logger.info("SQLite auto_vacuum set to INCREMENTAL")
