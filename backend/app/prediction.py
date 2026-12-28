from dataclasses import dataclass
from datetime import datetime
from typing import Dict, List, Optional
from sqlalchemy.orm import Session, joinedload

from .models import Counter, CounterService, Service, Token, utcnow
from .queue_logic import (
    calculate_counter_wait,
    get_counter_active_token,
    get_eligible_counters,
    order_counter_waiting_queue,
)
from .schemas import (
    PredictionAccuracyOut,
    PredictionComparisonItem,
    PredictionCounterWorkload,
    PredictionOut,
    PredictionOverviewOut,
    PredictionServiceSummary,
)

HISTORICAL_MIN_SAMPLES = 5
ACCURACY_MIN_SAMPLES = 5
MAX_VALID_SERVICE_MINUTES = 180.0
MAX_VALID_WAIT_MINUTES = 240.0


@dataclass
class ServiceDurationStats:
    sample_count: int
    avg_minutes: Optional[float]


def get_service_duration_stats(db: Session) -> Dict[int, ServiceDurationStats]:
    """
    Computes valid historical service durations (completed_at - started_at)
    per service from completed tokens, excluding cancelled, no-show, and incomplete rows.
    """
    completed_tokens = (
        db.query(Token.service_id, Token.started_at, Token.completed_at)
        .filter(
            Token.status == "completed",
            Token.started_at.isnot(None),
            Token.completed_at.isnot(None),
        )
        .all()
    )

    durations_by_service: Dict[int, List[float]] = {}
    for service_id, started_at, completed_at in completed_tokens:
        if completed_at <= started_at:
            continue
        dur_min = (completed_at - started_at).total_seconds() / 60.0
        if 0.1 <= dur_min <= MAX_VALID_SERVICE_MINUTES:
            durations_by_service.setdefault(service_id, []).append(dur_min)

    stats: Dict[int, ServiceDurationStats] = {}
    for service_id, vals in durations_by_service.items():
        avg_val = sum(vals) / len(vals)
        stats[service_id] = ServiceDurationStats(sample_count=len(vals), avg_minutes=avg_val)
    return stats


def _effective_service_minutes(
    service: Optional[Service],
    stats: Dict[int, ServiceDurationStats],
) -> tuple[float, bool, int]:
    if not service:
        return 5.0, False, 0
    s_stat = stats.get(service.id)
    if s_stat and s_stat.sample_count >= HISTORICAL_MIN_SAMPLES and s_stat.avg_minutes is not None:
        return float(s_stat.avg_minutes), True, s_stat.sample_count
    count = s_stat.sample_count if s_stat else 0
    return float(service.default_minutes), False, count


def _remaining_active_minutes_with_stats(
    active_token: Optional[Token],
    counter: Counter,
    stats: Dict[int, ServiceDurationStats],
    now: datetime,
) -> float:
    if not active_token or not active_token.service:
        return 0.0
    base_mins, _, _ = _effective_service_minutes(active_token.service, stats)
    expected = base_mins * float(counter.speed_factor)
    if active_token.status == "serving" and active_token.started_at:
        elapsed = max(0.0, (now - active_token.started_at).total_seconds() / 60.0)
        return max(0.5, expected - elapsed)
    return expected


def _build_range(estimate_minutes: int, used_historical: bool) -> tuple[int, int]:
    if estimate_minutes <= 0:
        return 0, 0
    spread = 0.15 if used_historical else 0.25
    margin = max(1, round(estimate_minutes * spread))
    return max(1, estimate_minutes - margin), estimate_minutes + margin


def predict_token_wait(
    db: Session,
    token: Token,
    now: Optional[datetime] = None,
    duration_stats: Optional[Dict[int, ServiceDurationStats]] = None,
) -> PredictionOut:
    now = now or utcnow()
    stats = duration_stats if duration_stats is not None else get_service_duration_stats(db)

    service = token.service or db.query(Service).filter(Service.id == token.service_id).first()
    service_name = service.name if service else "Service"
    _, used_hist, sample_count = _effective_service_minutes(service, stats)

    eligible_open = get_eligible_counters(db, token.service_id, only_open=True)
    compatible_names = [c.name for c in eligible_open]
    assigned_counter_name = token.counter.name if token.counter else None

    # Terminal statuses
    if token.status in ("completed", "cancelled", "no_show"):
        reason_map = {
            "completed": "Service has already been completed.",
            "cancelled": "This token was cancelled.",
            "no_show": "This token was marked as no-show.",
        }
        return PredictionOut(
            token_id=token.id,
            token_number=token.number,
            service_name=service_name,
            assigned_counter=assigned_counter_name,
            status=token.status,
            queue_position=0,
            people_ahead=0,
            compatible_counters=compatible_names,
            estimated_wait_minutes=0,
            estimated_wait_min=0,
            estimated_wait_max=0,
            confidence="High",
            prediction_method="Completed / Closed",
            historical_sample_count=sample_count,
            available=True,
            last_updated=now,
            explanation=reason_map[token.status],
        )

    # Currently called or serving
    if token.status in ("called", "serving"):
        expl = (
            f"Your token has been called at {assigned_counter_name or 'your counter'}."
            if token.status == "called"
            else f"Service is currently underway at {assigned_counter_name or 'your counter'}."
        )
        return PredictionOut(
            token_id=token.id,
            token_number=token.number,
            service_name=service_name,
            assigned_counter=assigned_counter_name,
            status=token.status,
            queue_position=1,
            people_ahead=0,
            compatible_counters=compatible_names,
            estimated_wait_minutes=0,
            estimated_wait_min=0,
            estimated_wait_max=0,
            confidence="High",
            prediction_method="Active at counter",
            historical_sample_count=sample_count,
            available=True,
            last_updated=now,
            explanation=expl,
        )

    # Waiting with no assigned counter
    if token.counter_id is None:
        if not eligible_open:
            return PredictionOut(
                token_id=token.id,
                token_number=token.number,
                service_name=service_name,
                assigned_counter=None,
                status=token.status,
                queue_position=0,
                people_ahead=0,
                compatible_counters=[],
                estimated_wait_minutes=None,
                estimated_wait_min=None,
                estimated_wait_max=None,
                confidence="Low",
                prediction_method="No eligible open counter",
                historical_sample_count=sample_count,
                available=False,
                last_updated=now,
                explanation="No operational counter currently supports this service. Please ask at the help desk.",
            )

        unassigned = (
            db.query(Token)
            .filter(
                Token.counter_id.is_(None),
                Token.status == "waiting",
                Token.service_id == token.service_id,
            )
            .order_by(Token.created_at.asc(), Token.id.asc())
            .all()
        )
        idx = next((i for i, t in enumerate(unassigned) if t.id == token.id), 0)
        eff_mins, _, _ = _effective_service_minutes(service, stats)
        best_counter_wait = min(calculate_counter_wait(db, c, now=now)[0] for c in eligible_open)
        est = max(1, round(best_counter_wait + idx * eff_mins))
        est_min, est_max = _build_range(est, used_hist)
        return PredictionOut(
            token_id=token.id,
            token_number=token.number,
            service_name=service_name,
            assigned_counter=None,
            status=token.status,
            queue_position=idx + 1,
            people_ahead=idx,
            compatible_counters=compatible_names,
            estimated_wait_minutes=est,
            estimated_wait_min=est_min,
            estimated_wait_max=est_max,
            confidence="Low",
            prediction_method="Configured fallback" if not used_hist else "Historical + live queue",
            historical_sample_count=sample_count,
            available=True,
            last_updated=now,
            explanation=f"Waiting for counter assignment across {len(eligible_open)} open compatible counter(s).",
        )

    # Waiting with an assigned counter
    counter = token.counter or db.query(Counter).filter(Counter.id == token.counter_id).first()
    if not counter or counter.status != "open":
        if not eligible_open:
            return PredictionOut(
                token_id=token.id,
                token_number=token.number,
                service_name=service_name,
                assigned_counter=assigned_counter_name,
                status=token.status,
                queue_position=0,
                people_ahead=0,
                compatible_counters=[],
                estimated_wait_minutes=None,
                estimated_wait_min=None,
                estimated_wait_max=None,
                confidence="Low",
                prediction_method="No eligible open counter",
                historical_sample_count=sample_count,
                available=False,
                last_updated=now,
                explanation=(
                    f"Assigned counter {assigned_counter_name or ''} is currently "
                    f"{counter.status if counter else 'unavailable'}, and no other compatible counter is open."
                ).strip(),
            )
        # Fallback estimate using available compatible counters without silently changing assignment
        eff_mins, _, _ = _effective_service_minutes(service, stats)
        est = max(1, round(min(calculate_counter_wait(db, c, now=now)[0] for c in eligible_open) + eff_mins))
        est_min, est_max = _build_range(est, used_hist)
        return PredictionOut(
            token_id=token.id,
            token_number=token.number,
            service_name=service_name,
            assigned_counter=assigned_counter_name,
            status=token.status,
            queue_position=1,
            people_ahead=0,
            compatible_counters=compatible_names,
            estimated_wait_minutes=est,
            estimated_wait_min=est_min,
            estimated_wait_max=est_max,
            confidence="Low",
            prediction_method="Configured fallback",
            historical_sample_count=sample_count,
            available=True,
            last_updated=now,
            explanation=(
                f"Counter {assigned_counter_name or ''} is {counter.status if counter else 'unavailable'}; "
                f"estimate based on {len(eligible_open)} open compatible counter(s)."
            ),
        )

    # Assigned counter is open -> compute exact queue order & workload
    active = get_counter_active_token(db, counter.id)
    remaining = _remaining_active_minutes_with_stats(active, counter, stats, now)

    waiting_tokens = (
        db.query(Token)
        .options(joinedload(Token.service))
        .filter(Token.counter_id == counter.id, Token.status == "waiting")
        .all()
    )
    ordered = order_counter_waiting_queue(counter, waiting_tokens, now=now)

    people_ahead = 0
    ahead_minutes = 0.0
    all_ahead_used_hist = used_hist
    for idx, tok in enumerate(ordered):
        if tok.id == token.id:
            people_ahead = idx
            break
        tok_mins, tok_hist, _ = _effective_service_minutes(tok.service, stats)
        if not tok_hist:
            all_ahead_used_hist = False
        ahead_minutes += tok_mins * float(counter.speed_factor)
    else:
        people_ahead = len(ordered)

    est = max(0, round(remaining + ahead_minutes))
    est_min, est_max = _build_range(est, all_ahead_used_hist)

    if used_hist:
        confidence = "High"
        method = "Historical + live queue"
        hist_note = f"using {sample_count} completed {service_name} records"
    elif sample_count > 0 or active is not None or people_ahead > 0:
        confidence = "Medium"
        method = "Live queue estimate"
        hist_note = "using live counter queue and configured service times"
    else:
        confidence = "Low"
        method = "Configured fallback"
        hist_note = "using configured default service duration (insufficient history)"

    if people_ahead == 0 and active is None:
        explanation = f"{counter.name} is currently free; you are next in line ({hist_note})."
    elif people_ahead == 0 and active is not None:
        explanation = (
            f"Counter {counter.name} is finishing {active.number} (~{max(1, round(remaining))} min left); "
            f"you are next ({hist_note})."
        )
    else:
        explanation = (
            f"Based on {people_ahead} customer(s) ahead at {counter.name} "
            f"(speed {counter.speed_factor:.1f}×) {hist_note}."
        )

    return PredictionOut(
        token_id=token.id,
        token_number=token.number,
        service_name=service_name,
        assigned_counter=counter.name,
        status=token.status,
        queue_position=people_ahead + 1,
        people_ahead=people_ahead,
        compatible_counters=compatible_names,
        estimated_wait_minutes=est,
        estimated_wait_min=est_min,
        estimated_wait_max=est_max,
        confidence=confidence,  # type: ignore[arg-type]
        prediction_method=method,
        historical_sample_count=sample_count,
        available=True,
        last_updated=now,
        explanation=explanation,
    )


def build_prediction_overview(db: Session, now: Optional[datetime] = None) -> PredictionOverviewOut:
    now = now or utcnow()
    stats = get_service_duration_stats(db)

    active_tokens = (
        db.query(Token)
        .options(joinedload(Token.service), joinedload(Token.counter))
        .filter(Token.status.in_(["waiting", "called", "serving"]))
        .order_by(Token.created_at.asc(), Token.id.asc())
        .all()
    )
    waiting_tokens = [t for t in active_tokens if t.status == "waiting"]

    service_preds: Dict[int, List[int]] = {}
    all_waiting_waits: List[int] = []
    for tok in waiting_tokens:
        pred = predict_token_wait(db, tok, now=now, duration_stats=stats)
        if pred.estimated_wait_minutes is not None:
            all_waiting_waits.append(pred.estimated_wait_minutes)
            service_preds.setdefault(tok.service_id, []).append(pred.estimated_wait_minutes)

    avg_pred = round(sum(all_waiting_waits) / len(all_waiting_waits), 1) if all_waiting_waits else None

    services = db.query(Service).order_by(Service.id.asc()).all()
    service_summaries: List[PredictionServiceSummary] = []
    for svc in services:
        waits = service_preds.get(svc.id, [])
        _, used_hist, sample_count = _effective_service_minutes(svc, stats)
        avg_w = round(sum(waits) / len(waits), 1) if waits else 0.0
        max_w = max(waits) if waits else 0
        service_summaries.append(
            PredictionServiceSummary(
                service_id=svc.id,
                service_code=svc.code,
                service_name=svc.name,
                active_waiting_count=len(waits),
                avg_predicted_wait_minutes=avg_w,
                max_predicted_wait_minutes=max_w,
                historical_sample_count=sample_count,
                using_historical_avg=used_hist,
            )
        )
    service_summaries.sort(key=lambda s: (s.max_predicted_wait_minutes, s.active_waiting_count), reverse=True)

    counters = (
        db.query(Counter)
        .options(joinedload(Counter.service_links))
        .order_by(Counter.id.asc())
        .all()
    )
    counter_workloads: List[PredictionCounterWorkload] = []
    for ctr in counters:
        est_w, q_len, _ = calculate_counter_wait(db, ctr, now=now)
        counter_workloads.append(
            PredictionCounterWorkload(
                counter_id=ctr.id,
                counter_name=ctr.name,
                status=ctr.status,
                waiting_count=q_len,
                estimated_wait_minutes=round(est_w, 1),
            )
        )
    counter_workloads.sort(key=lambda c: (c.estimated_wait_minutes, c.waiting_count), reverse=True)

    # Prediction accuracy evaluation (only completed tokens with stored prediction & valid timestamps)
    evaluated_tokens = (
        db.query(Token)
        .options(joinedload(Token.service))
        .filter(
            Token.status == "completed",
            Token.predicted_wait_minutes.isnot(None),
            Token.started_at.isnot(None),
        )
        .order_by(Token.completed_at.desc(), Token.id.desc())
        .limit(50)
        .all()
    )

    comparisons: List[PredictionComparisonItem] = []
    errors: List[float] = []
    pred_vals: List[float] = []
    actual_vals: List[float] = []

    for tok in evaluated_tokens:
        if not tok.started_at or tok.started_at < tok.created_at or tok.predicted_wait_minutes is None:
            continue
        actual_min = (tok.started_at - tok.created_at).total_seconds() / 60.0
        if actual_min > MAX_VALID_WAIT_MINUTES:
            continue
        pred_min = float(tok.predicted_wait_minutes)
        abs_err = abs(pred_min - actual_min)
        errors.append(abs_err)
        pred_vals.append(pred_min)
        actual_vals.append(actual_min)
        if len(comparisons) < 8:
            comparisons.append(
                PredictionComparisonItem(
                    token_number=tok.number,
                    service_name=tok.service.name if tok.service else "",
                    predicted_wait_minutes=round(pred_min, 1),
                    actual_wait_minutes=round(actual_min, 1),
                    abs_error_minutes=round(abs_err, 1),
                )
            )

    eval_count = len(errors)
    has_sufficient = eval_count >= ACCURACY_MIN_SAMPLES
    mae = round(sum(errors) / eval_count, 2) if has_sufficient else None
    avg_p = round(sum(pred_vals) / eval_count, 1) if has_sufficient else None
    avg_a = round(sum(actual_vals) / eval_count, 1) if has_sufficient else None

    return PredictionOverviewOut(
        active_tokens_count=len(active_tokens),
        waiting_tokens_count=len(waiting_tokens),
        avg_predicted_wait_minutes=avg_pred,
        longest_wait_services=service_summaries,
        high_workload_counters=counter_workloads,
        accuracy=PredictionAccuracyOut(
            evaluated_count=eval_count,
            min_samples_required=ACCURACY_MIN_SAMPLES,
            has_sufficient_data=has_sufficient,
            mae_minutes=mae,
            avg_predicted_minutes=avg_p,
            avg_actual_minutes=avg_a,
            recent_comparisons=comparisons,
            method_note=(
                "Rule-based queue simulation enhanced with service-specific historical averages "
                "(requires 5+ valid completed records per service). Initial Prediction MAE evaluates "
                "the original prediction captured at token creation against actual wait time; "
                "Confidence reflects data availability, not a statistical probability."
            ),
        ),
        updated_at=now,
    )
