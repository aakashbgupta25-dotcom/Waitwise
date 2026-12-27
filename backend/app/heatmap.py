from datetime import datetime
from typing import List, Optional
from sqlalchemy.orm import Session, joinedload

from .models import Counter, CounterService, utcnow
from .queue_logic import calculate_counter_wait
from .schemas import CounterServiceBrief, HeatmapCounterOut, HeatmapOut, HeatmapThresholds

# Configurable load-scoring thresholds
WAIT_FULL_SCALE_MINUTES = 25.0
QUEUE_FULL_SCALE_TOKENS = 6.0
WAIT_WEIGHT = 55.0
QUEUE_WEIGHT = 35.0
ACTIVE_WEIGHT = 10.0

LOW_LOAD_MAX = 39
MEDIUM_LOAD_MAX = 69


def compute_counter_load(
    status: str,
    supported_services_count: int,
    waiting_count: int,
    estimated_wait_minutes: float,
    has_active: bool,
) -> tuple[int, str, bool]:
    """
    Transparent rule-based counter load calculation (0-100).

    - Unavailable/paused/closed counters or counters with no supported services are always
      marked "Unavailable" and never treated as "Idle" or available capacity.
    - Open counters with no active customer and 0 waiting tokens are "Idle" (0).
    - Open counters with active/waiting load score from 1 to 100 across Low/Medium/High.
    """
    if status != "open" or supported_services_count == 0:
        return 0, "Unavailable", False

    if waiting_count == 0 and not has_active:
        return 0, "Idle", True

    wait_component = min(1.0, max(0.0, estimated_wait_minutes) / WAIT_FULL_SCALE_MINUTES) * WAIT_WEIGHT
    queue_component = min(1.0, max(0, waiting_count) / QUEUE_FULL_SCALE_TOKENS) * QUEUE_WEIGHT
    active_component = ACTIVE_WEIGHT if has_active else 0.0

    score = round(wait_component + queue_component + active_component)
    score = max(1, min(100, score))

    if score <= LOW_LOAD_MAX:
        category = "Low Load"
    elif score <= MEDIUM_LOAD_MAX:
        category = "Medium Load"
    else:
        category = "High Load"

    return score, category, True


def build_heatmap(db: Session, now: Optional[datetime] = None) -> HeatmapOut:
    now = now or utcnow()
    counters = (
        db.query(Counter)
        .options(joinedload(Counter.service_links).joinedload(CounterService.service))
        .order_by(Counter.id.asc())
        .all()
    )

    items: List[HeatmapCounterOut] = []
    for counter in counters:
        services = [
            CounterServiceBrief(
                id=cs.service.id,
                code=cs.service.code,
                name=cs.service.name,
                default_minutes=cs.service.default_minutes,
            )
            for cs in sorted(counter.service_links, key=lambda link: link.service_id)
            if cs.service
        ]

        est_wait, waiting_count, has_active = calculate_counter_wait(db, counter, now=now)
        load_score, load_category, is_available = compute_counter_load(
            status=counter.status,
            supported_services_count=len(services),
            waiting_count=waiting_count,
            estimated_wait_minutes=est_wait,
            has_active=has_active,
        )

        items.append(
            HeatmapCounterOut(
                counter_id=counter.id,
                counter_name=counter.name,
                status=counter.status,
                is_available=is_available,
                has_active_token=has_active,
                waiting_count=waiting_count,
                estimated_wait_minutes=round(est_wait, 1),
                load_score=load_score,
                load_category=load_category,  # type: ignore[arg-type]
                supported_services=services,
            )
        )

    return HeatmapOut(
        counters=items,
        thresholds=HeatmapThresholds(
            low_max=LOW_LOAD_MAX,
            medium_max=MEDIUM_LOAD_MAX,
            wait_scale_minutes=int(WAIT_FULL_SCALE_MINUTES),
            queue_scale_tokens=int(QUEUE_FULL_SCALE_TOKENS),
        ),
        updated_at=now,
    )
