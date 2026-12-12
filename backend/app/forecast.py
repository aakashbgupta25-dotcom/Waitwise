from datetime import datetime, timedelta
from typing import List
from sqlalchemy.orm import Session

from .models import Counter, Token, utcnow
from .schemas import ForecastActualVsAvgPoint, ForecastHourOut, ForecastOut

# Simulated historical average hourly arrivals by weekday (0=Mon..6=Sun) and hour (9..17)
# Peak around 11am-1pm (lunch/midday rush) and moderate morning/afternoon curves.
WEEKDAY_MULTIPLIER = {
    0: 1.15,  # Monday busy
    1: 1.00,
    2: 0.95,
    3: 1.00,
    4: 1.12,  # Friday busy
    5: 0.85,  # Saturday shorter/moderate
    6: 0.55,
}

BASE_HOURLY_ARRIVALS = {
    8: 8.0,
    9: 16.0,
    10: 22.0,
    11: 27.0,
    12: 24.0,
    13: 30.0,
    14: 25.0,
    15: 20.0,
    16: 18.0,
    17: 12.0,
    18: 8.0,
    19: 6.0,
    20: 5.0,
}


def _hour_label(hour_24: int) -> str:
    h = hour_24 % 24
    if h == 0:
        return "12 am"
    if h < 12:
        return f"{h} am"
    if h == 12:
        return "12 pm"
    return f"{h - 12} pm"


def _crowd_label(expected_arrivals: float) -> str:
    if expected_arrivals < 16:
        return "Low"
    if expected_arrivals < 26:
        return "Medium"
    return "High"


def compute_forecast(db: Session, now: datetime | None = None) -> ForecastOut:
    now = now or utcnow()
    weekday = now.weekday()
    mult = WEEKDAY_MULTIPLIER.get(weekday, 1.0)
    current_hour = max(8, min(17, now.hour))

    # Count today's actual tokens created by hour
    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    todays_tokens = db.query(Token).filter(Token.created_at >= start_of_day).all()

    actual_by_hour: dict[int, int] = {}
    for t in todays_tokens:
        h = t.created_at.hour
        actual_by_hour[h] = actual_by_hour.get(h, 0) + 1

    # Calculate today's actual-to-average ratio over observed hours up to current_hour
    observed_hours = [h for h in range(9, current_hour + 1)]
    if observed_hours:
        avg_sum = sum(BASE_HOURLY_ARRIVALS.get(h, 14.0) * mult for h in observed_hours)
        actual_sum = sum(actual_by_hour.get(h, 0) for h in observed_hours)
        # Blend with 1.0 baseline when sample size is small so early-hour spikes stay realistic
        raw_ratio = actual_sum / max(avg_sum, 1.0)
        today_ratio = round(max(0.65, min(1.55, 0.55 + 0.45 * raw_ratio if actual_sum > 0 else 1.0)), 2)
    else:
        today_ratio = 1.0

    # Next 4 hours forecast
    next_4_hours: List[ForecastHourOut] = []
    for offset in range(1, 5):
        target_hour = (now.hour + offset) % 24
        base = BASE_HOURLY_ARRIVALS.get(target_hour, 10.0) * mult
        expected = max(3, round(base * today_ratio))
        next_4_hours.append(
            ForecastHourOut(
                hour_label=_hour_label(target_hour),
                expected_arrivals=expected,
                historical_avg=round(base, 1),
                crowd_level=_crowd_label(expected),
            )
        )

    # Today's actual vs usual average across 9am..5pm
    today_vs_average: List[ForecastActualVsAvgPoint] = []
    for h in range(9, 18):
        hist = round(BASE_HOURLY_ARRIVALS.get(h, 12.0) * mult, 1)
        actual_val = None
        if h <= now.hour:
            actual_val = actual_by_hour.get(h, round(hist * today_ratio * 0.92))
        today_vs_average.append(
            ForecastActualVsAvgPoint(
                hour_label=_hour_label(h),
                historical_avg=hist,
                today_actual=actual_val,
            )
        )

    # Suggestion card
    paused_or_closed = db.query(Counter).filter(Counter.status != "open").all()
    peak_hour = max(next_4_hours, key=lambda x: x.expected_arrivals)
    current_waiting = db.query(Token).filter(Token.status == "waiting").count()

    if peak_hour.crowd_level == "High":
        if paused_or_closed:
            names = ", ".join(c.name for c in paused_or_closed[:2])
            suggestion = (
                f"High crowd expected at {peak_hour.hour_label} (~{peak_hour.expected_arrivals} arrivals). "
                f"Consider opening {names}."
            )
        else:
            suggestion = (
                f"High crowd expected at {peak_hour.hour_label} (~{peak_hour.expected_arrivals} arrivals). "
                f"Keep all 4 counters active and prioritize fast Cash withdrawal routing."
            )
    elif peak_hour.crowd_level == "Medium":
        if paused_or_closed:
            suggestion = (
                f"Moderate crowd expected around {peak_hour.hour_label} (~{peak_hour.expected_arrivals} arrivals). "
                f"Keep {paused_or_closed[0].name} ready to open if wait times pass 12 min."
            )
        else:
            suggestion = (
                f"Steady load expected through {peak_hour.hour_label} (~{peak_hour.expected_arrivals} arrivals). "
                f"Current 4-counter capacity is well balanced."
            )
    else:
        suggestion = (
            f"Low crowd expected over the next 4 hours (peak ~{peak_hour.expected_arrivals} at {peak_hour.hour_label}). "
            f"Ideal window for staff breaks or counter maintenance."
        )

    current_level = _crowd_label(max(peak_hour.expected_arrivals, current_waiting * 2))

    return ForecastOut(
        simulated=True,
        disclaimer="Forecast based on simulated historical weekday/hour arrivals adjusted by today's pace.",
        current_crowd_level=current_level,
        today_ratio=today_ratio,
        next_4_hours=next_4_hours,
        today_vs_average=today_vs_average,
        suggestion=suggestion,
    )
