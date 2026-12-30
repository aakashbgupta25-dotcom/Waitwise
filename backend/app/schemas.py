from datetime import date, datetime
from typing import List, Literal, Optional
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _validate_http_url(value: Optional[str], field_name: str) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    try:
        parsed = urlparse(cleaned)
    except ValueError as exc:
        raise ValueError(f"{field_name} is not a valid URL") from exc
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"{field_name} must be a valid http:// or https:// URL")
    if parsed.username or parsed.password:
        raise ValueError(f"{field_name} must not contain embedded credentials")
    if any(ch.isspace() for ch in cleaned):
        raise ValueError(f"{field_name} contains whitespace")
    if any(ch in cleaned for ch in ['"', "<", ">", "`", "\\"]):
        raise ValueError(f"{field_name} contains unsafe characters")
    return cleaned


AdCategory = Literal["savings", "fixed_deposit", "credit_card", "loan", "bank_service"]
AdStatus = Literal["active", "inactive"]


class ServiceBase(BaseModel):
    code: str = Field(..., min_length=1, max_length=8)
    name: str = Field(..., min_length=1, max_length=120)
    default_minutes: int = Field(..., ge=1, le=120)


class ServiceCreate(ServiceBase):
    pass


class ServiceUpdate(BaseModel):
    code: Optional[str] = Field(None, min_length=1, max_length=8)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    default_minutes: Optional[int] = Field(None, ge=1, le=120)


class ServiceOut(ServiceBase):
    id: int
    estimated_wait_minutes: Optional[float] = None
    available: bool = True
    waiting_count: int = 0
    recommended_counter_name: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class CounterServiceBrief(BaseModel):
    id: int
    code: str
    name: str
    default_minutes: int


class CounterCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    status: Literal["open", "paused", "closed"] = "open"
    speed_factor: float = Field(1.0, ge=0.5, le=3.0)
    service_ids: List[int] = Field(default_factory=list)


class CounterPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=64)
    status: Optional[Literal["open", "paused", "closed"]] = None
    speed_factor: Optional[float] = Field(None, ge=0.5, le=3.0)
    service_ids: Optional[List[int]] = None


class TokenBrief(BaseModel):
    id: int
    number: str
    service_id: int
    service_name: str
    service_code: str
    counter_id: Optional[int]
    counter_name: Optional[str]
    priority: bool
    priority_reason: Optional[str] = None
    status: str
    wait_so_far_minutes: float = 0.0
    over_30_min: bool = False
    created_at: datetime
    called_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    no_show_deadline: Optional[datetime] = None
    no_show_at: Optional[datetime] = None
    no_show_reason: Optional[str] = None
    remaining_seconds: Optional[int] = None


class CounterDetailOut(BaseModel):
    id: int
    name: str
    status: str
    speed_factor: float
    services: List[CounterServiceBrief]
    current_token: Optional[TokenBrief] = None
    waiting_tokens: List[TokenBrief] = Field(default_factory=list)
    queue_length: int = 0
    estimated_wait_minutes: float = 0.0
    served_today: int = 0


class TokenCreate(BaseModel):
    service_id: int
    priority: bool = False
    priority_reason: Optional[str] = None
    device_id: Optional[str] = None
    walk_in: bool = False


class TokenEventOut(BaseModel):
    id: int
    type: str
    reason: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class EligibleCounterOption(BaseModel):
    counter_id: int
    counter_name: str
    estimated_wait_minutes: float
    queue_length: int
    services_count: int


class TokenOut(BaseModel):
    id: int
    number: str
    service_id: int
    service_name: str
    service_code: str
    counter_id: Optional[int]
    counter_name: Optional[str]
    priority: bool
    priority_reason: Optional[str] = None
    status: str
    position: int
    ahead_count: int
    estimated_wait_minutes: int
    recommendation_reason: Optional[str] = None
    over_30_min: bool = False
    near_turn: bool = False
    eligible_counters: List[EligibleCounterOption] = Field(default_factory=list)
    existing_token_reused: bool = False
    created_at: datetime
    called_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    no_show_deadline: Optional[datetime] = None
    no_show_at: Optional[datetime] = None
    no_show_reason: Optional[str] = None
    remaining_seconds: Optional[int] = None
    customer_access_token: Optional[str] = None
    events: List[TokenEventOut] = Field(default_factory=list)


class ReassignRequest(BaseModel):
    counter_id: int
    reason: str = Field(..., min_length=2, max_length=240)


class AlertOut(BaseModel):
    id: str
    severity: Literal["warning", "danger", "info"]
    title: str
    description: str


class TimeSeriesPoint(BaseModel):
    label: str
    queue_length: int
    served_count: int = 0


class DashboardOut(BaseModel):
    branch_name: str
    crowd_level: Literal["Low", "Medium", "High"]
    waiting_total: int
    serving_total: int
    called_total: int
    avg_wait_minutes: float
    avg_wait_delta: float
    max_wait_minutes: float
    served_today: int
    served_last_hour: int
    counters: List[CounterDetailOut]
    alerts: List[AlertOut]
    queue_series: List[TimeSeriesPoint]
    recent_events: List[dict]
    updated_at: datetime


class ForecastHourOut(BaseModel):
    hour_label: str
    expected_arrivals: int
    historical_avg: float
    crowd_level: Literal["Low", "Medium", "High"]


class ForecastActualVsAvgPoint(BaseModel):
    hour_label: str
    historical_avg: float
    today_actual: Optional[int] = None


class ForecastOut(BaseModel):
    simulated: bool = True
    disclaimer: str
    current_crowd_level: Literal["Low", "Medium", "High"]
    today_ratio: float
    next_4_hours: List[ForecastHourOut]
    today_vs_average: List[ForecastActualVsAvgPoint]
    suggestion: str


class SimulationRequest(BaseModel):
    num_customers: int = Field(120, ge=20, le=500)
    arrival_pattern: Literal["steady", "morning_rush", "lunch_spike", "two_peaks"] = "morning_rush"
    seed: int = Field(42, ge=0, le=999999)


class PolicyMetricsOut(BaseModel):
    policy_key: str
    policy_name: str
    avg_wait_minutes: float
    max_wait_minutes: float
    pct_within_15_min: float
    counter_utilisation_pct: float
    incompatible_assignments: int


class SimulationSeriesOut(BaseModel):
    labels: List[str]
    shortest_queue: List[int]
    shared_fcfs: List[int]
    crowdguard: List[int]


class SimulationOut(BaseModel):
    num_customers: int
    arrival_pattern: str
    seed: int
    metrics: List[PolicyMetricsOut]
    queue_length_over_time: SimulationSeriesOut
    summary: str


class DisplayOut(BaseModel):
    branch_name: str
    crowd_level: Literal["Low", "Medium", "High"]
    now_calling: Optional[TokenBrief] = None
    calling_list: List[TokenBrief] = Field(default_factory=list)
    counters: List[CounterDetailOut] = Field(default_factory=list)
    updated_at: datetime


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class AuthUserOut(BaseModel):
    username: str
    role: Literal["operator", "admin", "display"]
    display_name: str
    allowed_roles: List[str]


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: AuthUserOut


HeatmapLoadCategory = Literal["Idle", "Low Load", "Medium Load", "High Load", "Unavailable"]


class HeatmapThresholds(BaseModel):
    low_max: int
    medium_max: int
    wait_scale_minutes: int
    queue_scale_tokens: int


class HeatmapCounterOut(BaseModel):
    counter_id: int
    counter_name: str
    status: str
    is_available: bool
    has_active_token: bool
    waiting_count: int
    estimated_wait_minutes: float
    load_score: int
    load_category: HeatmapLoadCategory
    supported_services: List[CounterServiceBrief] = Field(default_factory=list)


class HeatmapOut(BaseModel):
    counters: List[HeatmapCounterOut] = Field(default_factory=list)
    thresholds: HeatmapThresholds
    updated_at: datetime


PredictionConfidence = Literal["High", "Medium", "Low"]


class PredictionOut(BaseModel):
    token_id: int
    token_number: str
    service_name: str
    assigned_counter: Optional[str] = None
    status: str
    queue_position: int
    people_ahead: int
    compatible_counters: List[str] = Field(default_factory=list)
    estimated_wait_minutes: Optional[int] = None
    estimated_wait_min: Optional[int] = None
    estimated_wait_max: Optional[int] = None
    confidence: PredictionConfidence
    prediction_method: str
    historical_sample_count: int = 0
    available: bool = True
    last_updated: datetime
    explanation: str


class PredictionServiceSummary(BaseModel):
    service_id: int
    service_code: str
    service_name: str
    active_waiting_count: int
    avg_predicted_wait_minutes: float
    max_predicted_wait_minutes: int
    historical_sample_count: int
    using_historical_avg: bool


class PredictionCounterWorkload(BaseModel):
    counter_id: int
    counter_name: str
    status: str
    waiting_count: int
    estimated_wait_minutes: float


class PredictionComparisonItem(BaseModel):
    token_number: str
    service_name: str
    predicted_wait_minutes: float
    actual_wait_minutes: float
    abs_error_minutes: float


class PredictionAccuracyOut(BaseModel):
    evaluated_count: int
    min_samples_required: int
    has_sufficient_data: bool
    mae_minutes: Optional[float] = None
    avg_predicted_minutes: Optional[float] = None
    avg_actual_minutes: Optional[float] = None
    recent_comparisons: List[PredictionComparisonItem] = Field(default_factory=list)
    method_note: str


class PredictionOverviewOut(BaseModel):
    active_tokens_count: int
    waiting_tokens_count: int
    avg_predicted_wait_minutes: Optional[float] = None
    longest_wait_services: List[PredictionServiceSummary] = Field(default_factory=list)
    high_workload_counters: List[PredictionCounterWorkload] = Field(default_factory=list)
    accuracy: PredictionAccuracyOut
    updated_at: datetime


class NoShowSettingsOut(BaseModel):
    grace_period_seconds: int
    min_seconds: int
    max_seconds: int


class NoShowSettingsPatch(BaseModel):
    grace_period_seconds: int = Field(..., ge=15, le=600)


class NotificationOut(BaseModel):
    id: int
    token_id: int
    event_type: str
    title: str
    message: str
    is_read: bool
    push_status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NotificationListOut(BaseModel):
    token_id: int
    unread_count: int
    notifications: List[NotificationOut] = Field(default_factory=list)


class PushSubscriptionKeys(BaseModel):
    p256dh: Optional[str] = None
    auth: Optional[str] = None


class PushSubscriptionCreate(BaseModel):
    token_id: int
    endpoint: str = Field(..., min_length=8, max_length=2000)
    keys: Optional[PushSubscriptionKeys] = None


class PushSubscriptionDelete(BaseModel):
    token_id: int
    endpoint: Optional[str] = None


class NotificationAnalyticsOut(BaseModel):
    total_notifications: int
    unread_notifications: int
    push_sent_count: int
    push_failed_count: int
    active_subscriptions_count: int
    by_event_type: dict[str, int] = Field(default_factory=dict)


class AdvertisementCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=3, max_length=120)
    description: str = Field(..., min_length=10, max_length=500)
    image_url: Optional[str] = Field(None, max_length=1024)
    destination_url: str = Field(..., min_length=8, max_length=1024)
    category: AdCategory
    start_date: date
    end_date: date
    status: AdStatus = "inactive"
    target_branch: Optional[str] = Field(None, max_length=120)
    target_service: Optional[str] = Field(None, max_length=8)

    @field_validator("title", "description", "target_branch", "target_service", mode="before")
    @classmethod
    def _strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("destination_url", "image_url")
    @classmethod
    def _validate_url(cls, value):
        return _validate_http_url(value, "URL")

    @field_validator("target_service")
    @classmethod
    def _normalize_service(cls, value):
        return value.upper() if value and value.strip() else None

    @field_validator("end_date")
    @classmethod
    def _validate_date_range(cls, end_date, info):
        start_date = info.data.get("start_date")
        if start_date is not None and end_date < start_date:
            raise ValueError("end_date must be on or after start_date")
        return end_date


class AdvertisementUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Optional[str] = Field(None, min_length=3, max_length=120)
    description: Optional[str] = Field(None, min_length=10, max_length=500)
    image_url: Optional[str] = Field(None, max_length=1024)
    destination_url: Optional[str] = Field(None, min_length=8, max_length=1024)
    category: Optional[AdCategory] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    status: Optional[AdStatus] = None
    target_branch: Optional[str] = Field(None, max_length=120)
    target_service: Optional[str] = Field(None, max_length=8)

    @field_validator("title", "description", "target_branch", "target_service", mode="before")
    @classmethod
    def _strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("destination_url", "image_url")
    @classmethod
    def _validate_url(cls, value):
        return _validate_http_url(value, "URL")

    @field_validator("target_service")
    @classmethod
    def _normalize_service(cls, value):
        return value.upper() if value and value.strip() else None

    @model_validator(mode="after")
    def _reject_null_required_fields(self):
        nullable_fields = {"image_url", "target_branch", "target_service"}
        for field in self.model_fields_set:
            if field not in nullable_fields and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class AdStatusUpdate(BaseModel):
    status: AdStatus


class AdvertisementOut(BaseModel):
    id: int
    title: str
    description: str
    image_url: Optional[str] = None
    destination_url: str
    category: str
    start_date: date
    end_date: date
    status: str
    target_branch: Optional[str] = None
    target_service: Optional[str] = None
    impressions: int = 0
    clicks: int = 0
    ctr: float = 0.0
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AdvertisementCustomerOut(BaseModel):
    id: int
    title: str
    description: str
    image_url: Optional[str] = None
    destination_url: str
    category: str
    target_branch: Optional[str] = None
    target_service: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class AdEngagementRequest(BaseModel):
    token_id: int = Field(..., ge=1)


class AdOverviewOut(BaseModel):
    total_advertisements: int
    active_advertisements: int
    total_impressions: int
    total_clicks: int
    overall_ctr: float


class AdAnalyticsOut(BaseModel):
    overview: AdOverviewOut
    campaigns: List[AdvertisementOut]
