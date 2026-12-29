from dataclasses import dataclass
from datetime import datetime, timedelta
import threading
from typing import List, Optional, Tuple
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from .models import Counter, CounterService, Event, Service, Token, utcnow

# Global lock to serialize call-next and counter reassignment operations so two
# operators calling simultaneously never claim the same token.
queue_lock = threading.RLock()

THIRTY_MINUTES_SECONDS = 30 * 60


@dataclass
class CounterCandidate:
    counter: Counter
    estimated_wait: float
    queue_length: int
    services_count: int
    has_active: bool


@dataclass
class RecommendationResult:
    counter: Counter
    estimated_wait: float
    reason: str
    candidates: List[CounterCandidate]


def get_counter_active_token(db: Session, counter_id: int) -> Optional[Token]:
    return (
        db.query(Token)
        .options(joinedload(Token.service))
        .filter(Token.counter_id == counter_id, Token.status.in_(["serving", "called"]))
        .order_by(Token.called_at.asc(), Token.id.asc())
        .first()
    )


def get_remaining_active_minutes(active_token: Optional[Token], counter: Counter, now: Optional[datetime] = None) -> float:
    if not active_token or not active_token.service:
        return 0.0
    now = now or utcnow()
    expected = float(active_token.service.default_minutes) * float(counter.speed_factor)
    if active_token.status == "serving" and active_token.started_at:
        elapsed = max(0.0, (now - active_token.started_at).total_seconds() / 60.0)
        return max(0.5, expected - elapsed)
    return expected


def calculate_counter_wait(db: Session, counter: Counter, now: Optional[datetime] = None) -> Tuple[float, int, bool]:
    now = now or utcnow()
    active_token = get_counter_active_token(db, counter.id)
    remaining = get_remaining_active_minutes(active_token, counter, now)

    waiting_tokens = (
        db.query(Token)
        .options(joinedload(Token.service))
        .filter(Token.counter_id == counter.id, Token.status == "waiting")
        .all()
    )
    waiting_sum = sum(float(t.service.default_minutes) * float(counter.speed_factor) for t in waiting_tokens if t.service)
    return remaining + waiting_sum, len(waiting_tokens), active_token is not None


def get_eligible_counters(
    db: Session,
    service_id: int,
    exclude_counter_id: Optional[int] = None,
    only_open: bool = True,
) -> List[Counter]:
    query = (
        db.query(Counter)
        .join(CounterService, Counter.id == CounterService.counter_id)
        .options(joinedload(Counter.service_links))
        .filter(CounterService.service_id == service_id)
    )
    if only_open:
        query = query.filter(Counter.status == "open")
    if exclude_counter_id is not None:
        query = query.filter(Counter.id != exclude_counter_id)
    return query.order_by(Counter.id.asc()).all()


def recommend_counter(
    db: Session,
    service_id: int,
    exclude_counter_id: Optional[int] = None,
    now: Optional[datetime] = None,
) -> Optional[RecommendationResult]:
    now = now or utcnow()
    service = db.query(Service).filter(Service.id == service_id).first()
    if not service:
        return None

    eligible = get_eligible_counters(db, service_id, exclude_counter_id=exclude_counter_id, only_open=True)
    if not eligible:
        return None

    candidates: List[CounterCandidate] = []
    for counter in eligible:
        wait, q_len, has_active = calculate_counter_wait(db, counter, now=now)
        candidates.append(
            CounterCandidate(
                counter=counter,
                estimated_wait=wait,
                queue_length=q_len,
                services_count=len(counter.service_links),
                has_active=has_active,
            )
        )

    min_wait = min(c.estimated_wait for c in candidates)
    within_two = [c for c in candidates if c.estimated_wait <= min_wait + 2.0]
    within_two.sort(key=lambda c: (c.services_count, c.estimated_wait, c.counter.speed_factor, c.counter.id))
    best = within_two[0]

    rounded_wait = max(0, round(best.estimated_wait))
    if len(candidates) == 1:
        reason = f"Only open counter for {service.name} (~{rounded_wait} min wait)"
    elif best.estimated_wait > min_wait + 0.05:
        reason = (
            f"Specialist counter for {service.name} (~{rounded_wait} min wait; "
            f"keeps multi-service counters free)"
        )
    elif best.queue_length == 0 and not best.has_active:
        reason = f"Available immediately at {best.counter.name} for {service.name}"
    else:
        reason = f"Shortest wait for {service.name} (~{rounded_wait} min across {best.queue_length} waiting)"

    candidates.sort(key=lambda c: (c.estimated_wait, c.services_count, c.counter.id))
    return RecommendationResult(
        counter=best.counter,
        estimated_wait=best.estimated_wait,
        reason=reason,
        candidates=candidates,
    )


def is_over_30_min(token: Token, now: Optional[datetime] = None) -> bool:
    if token.status != "waiting":
        return False
    now = now or utcnow()
    return (now - token.created_at).total_seconds() > THIRTY_MINUTES_SECONDS


def order_counter_waiting_queue(
    counter: Counter,
    waiting_tokens: List[Token],
    now: Optional[datetime] = None,
) -> List[Token]:
    """
    Orders waiting tokens for a counter in the exact dispatch sequence enforced by the fairness rules:
    1. Tokens waiting > 30 minutes are escalated and called first (oldest first).
    2. At most 1 priority token is called before the next regular token.
    3. Regular tokens stay in strict arrival order (never overtaken by newer regular tokens).
    """
    now = now or utcnow()
    pool = sorted(waiting_tokens, key=lambda t: (t.created_at, t.id))
    ordered: List[Token] = []
    prev_priority = bool(counter.last_called_priority)

    while pool:
        escalated = [t for t in pool if (now - t.created_at).total_seconds() > THIRTY_MINUTES_SECONDS]
        if escalated:
            chosen = escalated[0]
            pool.remove(chosen)
            ordered.append(chosen)
            prev_priority = bool(chosen.priority)
            continue

        prio = [t for t in pool if t.priority]
        reg = [t for t in pool if not t.priority]

        if prio and reg:
            if prev_priority:
                chosen = reg[0]
                prev_priority = False
            else:
                chosen = prio[0]
                prev_priority = True
        elif prio:
            chosen = prio[0]
            prev_priority = True
        else:
            chosen = reg[0]
            prev_priority = False

        pool.remove(chosen)
        ordered.append(chosen)

    return ordered


def compute_token_position_and_wait(db: Session, token: Token, now: Optional[datetime] = None) -> Tuple[int, int, int]:
    """Returns (position, ahead_count, estimated_wait_minutes)."""
    now = now or utcnow()
    if token.status in ("called", "serving"):
        return 1, 0, 0
    if token.status in ("completed", "no_show", "cancelled"):
        return 0, 0, 0

    if not token.counter_id:
        # Unassigned waiting token
        unassigned = (
            db.query(Token)
            .filter(Token.counter_id.is_(None), Token.status == "waiting", Token.service_id == token.service_id)
            .order_by(Token.created_at.asc(), Token.id.asc())
            .all()
        )
        idx = next((i for i, t in enumerate(unassigned) if t.id == token.id), 0)
        svc_mins = token.service.default_minutes if token.service else 5
        return idx + 1, idx, max(1, (idx + 1) * svc_mins)

    counter = db.query(Counter).filter(Counter.id == token.counter_id).first()
    if not counter:
        return 1, 0, 0

    active = get_counter_active_token(db, counter.id)
    remaining = get_remaining_active_minutes(active, counter, now)

    waiting_tokens = (
        db.query(Token)
        .options(joinedload(Token.service))
        .filter(Token.counter_id == counter.id, Token.status == "waiting")
        .all()
    )
    ordered = order_counter_waiting_queue(counter, waiting_tokens, now=now)
    ahead_count = 0
    ahead_minutes = 0.0
    for idx, t in enumerate(ordered):
        if t.id == token.id:
            ahead_count = idx
            break
        if t.service:
            ahead_minutes += float(t.service.default_minutes) * float(counter.speed_factor)
    else:
        ahead_count = len(ordered)

    total_wait = round(remaining + ahead_minutes)
    return ahead_count + 1, ahead_count, max(0, total_wait)


def generate_token_number(db: Session, service: Service) -> str:
    prefix = f"{service.code}-"
    existing_numbers = (
        db.query(Token.number)
        .filter(Token.number.like(f"{prefix}%"))
        .all()
    )
    max_num = 0
    for (num_str,) in existing_numbers:
        try:
            suffix = int(num_str.split("-", 1)[1])
            if suffix > max_num:
                max_num = suffix
        except (IndexError, ValueError):
            continue
    return f"{prefix}{max_num + 1:03d}"


def handle_counter_status_change(
    db: Session,
    counter: Counter,
    old_status: str,
    new_status: str,
    now: Optional[datetime] = None,
) -> int:
    """
    Reassigns waiting tokens in original arrival order when a counter pauses/closes,
    and absorbs unassigned waiting tokens if a counter opens.
    Returns number of reassigned tokens.
    """
    now = now or utcnow()
    reassigned_count = 0

    if new_status in ("paused", "closed") and old_status != new_status:
        waiting_tokens = (
            db.query(Token)
            .filter(Token.counter_id == counter.id, Token.status == "waiting")
            .order_by(Token.created_at.asc(), Token.id.asc())
            .all()
        )
        for token in waiting_tokens:
            rec = recommend_counter(db, token.service_id, exclude_counter_id=counter.id, now=now)
            if rec:
                old_cid = token.counter_id
                token.counter_id = rec.counter.id
                token.recommendation_reason = f"Moved from {counter.name} ({new_status}): {rec.reason}"
                db.add(
                    Event(
                        token_id=token.id,
                        type="reassigned",
                        reason=f"Counter {counter.name} {new_status} -> moved to {rec.counter.name}",
                        created_at=now,
                    )
                )
                try:
                    from .notifications import notify_counter_changed
                    notify_counter_changed(db, token, old_cid, rec.counter.id, rec.counter.name, now=now)
                except Exception:
                    pass
            else:
                token.counter_id = None
                token.recommendation_reason = "Waiting for an eligible counter to open"
                db.add(
                    Event(
                        token_id=token.id,
                        type="unassigned",
                        reason=f"Counter {counter.name} {new_status}; no other eligible open counter",
                        created_at=now,
                    )
                )
            reassigned_count += 1
        db.flush()

    elif new_status == "open":
        supported_service_ids = {cs.service_id for cs in counter.service_links}
        if supported_service_ids:
            unassigned = (
                db.query(Token)
                .filter(
                    Token.counter_id.is_(None),
                    Token.status == "waiting",
                    Token.service_id.in_(supported_service_ids),
                )
                .order_by(Token.created_at.asc(), Token.id.asc())
                .all()
            )
            for token in unassigned:
                rec = recommend_counter(db, token.service_id, now=now)
                if rec:
                    old_cid = token.counter_id
                    token.counter_id = rec.counter.id
                    token.recommendation_reason = f"Assigned to {rec.counter.name}: {rec.reason}"
                    db.add(
                        Event(
                            token_id=token.id,
                            type="reassigned",
                            reason=f"{counter.name} opened -> assigned to {rec.counter.name}",
                            created_at=now,
                        )
                    )
                    try:
                        from .notifications import notify_counter_changed
                        notify_counter_changed(db, token, old_cid, rec.counter.id, rec.counter.name, now=now)
                    except Exception:
                        pass
                    reassigned_count += 1
            db.flush()

    return reassigned_count


def call_next_for_counter(db: Session, counter_id: int, now: Optional[datetime] = None) -> Optional[Token]:
    with queue_lock:
        now = now or utcnow()
        counter = db.query(Counter).filter(Counter.id == counter_id).first()
        if not counter:
            raise ValueError("Counter not found")
        if counter.status != "open":
            raise ValueError(f"Counter {counter.name} is {counter.status} and cannot call tokens")

        active = get_counter_active_token(db, counter.id)
        if active:
            raise ValueError(f"Counter {counter.name} already has active token {active.number} ({active.status})")

        waiting_tokens = (
            db.query(Token)
            .options(joinedload(Token.service))
            .filter(Token.counter_id == counter.id, Token.status == "waiting")
            .all()
        )
        if not waiting_tokens:
            return None

        ordered = order_counter_waiting_queue(counter, waiting_tokens, now=now)
        next_token = ordered[0]

        next_token.status = "called"
        next_token.called_at = now
        from .no_show import get_grace_period_seconds
        grace_seconds = get_grace_period_seconds(db)
        next_token.no_show_deadline = now + timedelta(seconds=grace_seconds)
        counter.last_called_priority = bool(next_token.priority)

        escalated_note = " (escalated >30m wait)" if is_over_30_min(next_token, now) else ""
        prio_note = " (priority)" if next_token.priority else ""
        db.add(
            Event(
                token_id=next_token.id,
                type="called",
                reason=f"Called by {counter.name}{prio_note}{escalated_note}",
                created_at=now,
            )
        )
        db.add(
            Event(
                token_id=next_token.id,
                type="countdown_started",
                reason=f"Grace period countdown started ({grace_seconds}s)",
                created_at=now,
            )
        )
        db.commit()
        db.refresh(next_token)
        try:
            from .notifications import evaluate_queue_notifications, notify_token_called
            notify_token_called(db, next_token, counter.name, grace_seconds, now=now)
            evaluate_queue_notifications(db, counter_id=counter.id, now=now)
            db.commit()
        except Exception:
            pass
        return next_token


def get_crowd_level_from_waiting(waiting_count: int) -> str:
    if waiting_count <= 5:
        return "Low"
    if waiting_count <= 14:
        return "Medium"
    return "High"
