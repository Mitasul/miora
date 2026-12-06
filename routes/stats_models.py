"""
Stats 统计路由的 Pydantic 响应模型与纯辅助转换函数。

由 routes.stats 重新导出，保持外部与测试导入兼容。
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from functools import lru_cache
import hashlib
from typing import Any, Dict, List, Literal, Mapping, Optional

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_serializer
from sqlalchemy import func

from core.d1_client import parse_d1_datetime
from db import RequestStat
from routes.logs import parse_datetime_input


def _bool_from_db(value) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        v = value.strip().lower()
        if v in {"1", "true", "yes", "y", "on"}:
            return True
        if v in {"0", "false", "no", "n", "off", ""}:
            return False
    return bool(value)


class TokenUsageEntry(BaseModel):
    api_key_prefix: str
    model: str
    total_prompt_tokens: int
    total_completion_tokens: int
    total_tokens: int
    request_count: int


class QueryDetails(BaseModel):
    model_config = {'protected_namespaces': ()}

    start_datetime: Optional[str] = None
    end_datetime: Optional[str] = None
    api_key_filter: Optional[str] = None
    model_filter: Optional[str] = None
    credits: Optional[str] = None
    total_cost: Optional[str] = None
    balance: Optional[str] = None


class TokenUsageResponse(BaseModel):
    usage: List[TokenUsageEntry]
    query_details: QueryDetails


class ChannelKeyRanking(BaseModel):
    api_key: str
    success_count: int
    total_requests: int
    success_rate: float
    total_prompt_tokens: int = 0
    total_completion_tokens: int = 0
    total_tokens: int = 0


class ChannelKeyRankingsResponse(BaseModel):
    rankings: List[ChannelKeyRanking]
    query_details: QueryDetails


class TokenInfo(BaseModel):
    api_key_prefix: str
    model: str
    total_prompt_tokens: int
    total_completion_tokens: int
    total_tokens: int
    request_count: int


class ApiKeyState(BaseModel):
    credits: float
    created_at: datetime
    all_tokens_info: List[Dict[str, Any]]
    total_cost: float
    enabled: bool

    @field_serializer('created_at')
    def serialize_dt(self, dt: datetime):
        return dt.isoformat()


class ApiKeysStatesResponse(BaseModel):
    api_keys_states: Dict[str, ApiKeyState]


class QuotaResetRequest(BaseModel):
    api_key: str
    status_key: str


class KeyAnalyticsSummaryItem(BaseModel):
    key_hash: str
    api_key_prefix: str
    api_key_name: Optional[str] = None
    api_key_group: Optional[str] = None
    total_requests: int = 0
    success_count: int = 0
    success_rate: float = 0.0
    total_prompt_tokens: int = 0
    total_completion_tokens: int = 0
    total_cost: float = 0.0
    unique_ips: int = 0
    unique_models: int = 0
    last_used: Optional[str] = None


class KeyAnalyticsOverview(BaseModel):
    total_requests: int = 0
    total_cost: float = 0.0
    active_keys: int = 0
    active_ips: int = 0


class KeyAnalyticsSummaryResponse(BaseModel):
    data: List[KeyAnalyticsSummaryItem]
    summary: KeyAnalyticsOverview = Field(default_factory=KeyAnalyticsOverview)
    start_datetime: Optional[str] = None
    end_datetime: Optional[str] = None
    hours: Optional[int] = None
    limit: int = 50


class KeyAnalyticsIpDistributionItem(BaseModel):
    ip: Optional[str] = None
    request_count: int = 0
    last_used: Optional[str] = None
    blocked: bool = False
    quota_summary: Optional[Dict[str, Any]] = None


class KeyAnalyticsModelDistributionItem(BaseModel):
    model: Optional[str] = None
    request_count: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0


class KeyAnalyticsModelTrendEntry(BaseModel):
    timestamp: str
    model: str
    request_count: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0


class KeyAnalyticsIpTrendEntry(BaseModel):
    timestamp: str
    request_count: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0


class KeyAnalyticsIpDetailResponse(BaseModel):
    key_hash: str
    ip: str
    request_count: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0
    last_used: Optional[str] = None
    model_distribution: List[KeyAnalyticsModelDistributionItem]
    trend: List[KeyAnalyticsIpTrendEntry]
    quota_rules: List[Dict[str, Any]] = Field(default_factory=list)
    granularity: Literal["hour", "day"]
    start_datetime: Optional[str] = None
    end_datetime: Optional[str] = None


class KeyAnalyticsRecentErrorItem(BaseModel):
    timestamp: Optional[str] = None
    model: Optional[str] = None
    status_code: Optional[int] = None
    provider: Optional[str] = None


class KeyAnalyticsDetailResponse(BaseModel):
    key_hash: str
    api_key_prefix: str
    api_key_name: Optional[str] = None
    api_key_group: Optional[str] = None
    ip_distribution: List[KeyAnalyticsIpDistributionItem]
    model_distribution: List[KeyAnalyticsModelDistributionItem]
    model_trend: List[KeyAnalyticsModelTrendEntry]
    model_trend_models: List[str] = []
    recent_errors: List[KeyAnalyticsRecentErrorItem]
    granularity: Literal["hour", "day"]
    start_datetime: Optional[str] = None
    end_datetime: Optional[str] = None


def _build_key_analytics_time_range(
    hours: Optional[int],
    start_datetime: Optional[str],
    end_datetime: Optional[str],
) -> tuple[datetime, datetime, Optional[int]]:
    now = datetime.now(timezone.utc)
    effective_hours = hours if hours is not None else 24

    try:
        if start_datetime or end_datetime:
            start_dt = parse_datetime_input(start_datetime) if start_datetime else now - timedelta(hours=effective_hours)
            end_dt = parse_datetime_input(end_datetime) if end_datetime else now
        else:
            start_dt = now - timedelta(hours=effective_hours)
            end_dt = now
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    if end_dt < start_dt:
        raise HTTPException(status_code=400, detail="end_datetime cannot be before start_datetime.")

    return start_dt, end_dt, effective_hours


def _safe_int(value: Any) -> int:
    if value is None or isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return value
    try:
        return int(Decimal(str(value)))
    except Exception:
        return 0


def _safe_float(value: Any) -> float:
    if value is None:
        return 0.0
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


@lru_cache(maxsize=2048)
def _key_analytics_hash(api_key: str) -> str:
    return hashlib.sha256((api_key or "").encode("utf-8")).hexdigest()[:16]


def _key_analytics_prefix(api_key: str) -> str:
    text = str(api_key or "")
    if not text:
        return ""
    if len(text) <= 8:
        return f"{text}***"
    return f"{text[:8]}***"


def _stringify_datetime(value: Any) -> Optional[str]:
    if value is None:
        return None
    parsed = parse_d1_datetime(value)
    if parsed is not None:
        return parsed.isoformat()
    return str(value)


def _key_analytics_summary_from_row(row: Mapping[str, Any]) -> Dict[str, Any]:
    api_key = str(row.get("api_key") or "")
    total_requests = _safe_int(row.get("total_requests"))
    success_count = _safe_int(row.get("success_count"))
    success_rate = round((success_count / total_requests) * 100, 2) if total_requests > 0 else 0.0

    return {
        "key_hash": _key_analytics_hash(api_key),
        "api_key_prefix": _key_analytics_prefix(api_key),
        "api_key_name": row.get("api_key_name"),
        "api_key_group": row.get("api_key_group"),
        "total_requests": total_requests,
        "success_count": success_count,
        "success_rate": success_rate,
        "total_prompt_tokens": _safe_int(row.get("total_prompt_tokens")),
        "total_completion_tokens": _safe_int(row.get("total_completion_tokens")),
        "total_cost": round(_safe_float(row.get("total_cost")), 8),
        "unique_ips": _safe_int(row.get("unique_ips")),
        "unique_models": _safe_int(row.get("unique_models")),
        "last_used": _stringify_datetime(row.get("last_used")),
    }


def _key_analytics_cost_sql() -> str:
    return "(COALESCE(prompt_tokens, 0) * COALESCE(prompt_price, 0.0) + COALESCE(completion_tokens, 0) * COALESCE(completion_price, 0.0)) / 1000000.0"


def _key_analytics_sa_cost_expr():
    return (
        func.coalesce(RequestStat.prompt_tokens, 0) * func.coalesce(RequestStat.prompt_price, 0.0)
        + func.coalesce(RequestStat.completion_tokens, 0) * func.coalesce(RequestStat.completion_price, 0.0)
    ) / 1000000.0
