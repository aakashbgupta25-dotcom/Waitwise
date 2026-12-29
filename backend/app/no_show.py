from datetime import datetime, timedelta
from typing import Optional
from sqlalchemy.orm import Session, joinedload

from .models import AppSetting, Event, Token, utcnow
from .queue_logic import queue_lock

GRACE_SETTING_KEY = "no_show_grace_seconds"
DEFAULT_GRACE_SECONDS = 90
MIN_GRACE_SECONDS = 15
MAX_GRACE_SECONDS = 600


def get_grace_period_seconds(db: Session) -> int:
    row = db.query(AppSetting).filter(AppSetting.key == GRACE_SETTING_KEY).first()
    if not row:
        return DEFAULT_GRACE_SECONDS
    try:
        val = int(row.value)
        return max(MIN_GRACE_SECONDS, min(MAX_GRACE_SECONDS, val))
    except ValueError:
        return DEFAULT_GRACE_SECONDS


def set_grace_period_seconds(db: Session, seconds: int, now: Optional[datetime] = None) -> int:
    now = now or utcnow()
    clamped = max(MIN_GRACE_SECONDS, min(MAX_GRACE_SECONDS, int(seconds)))
    row = db.query(AppSetting).filter(AppSetting.key == GRACE_SETTING_KEY).first()
    if row:
        row.value = str(clamped)
        row.updated_at = now
    else:
        db.add(AppSetting(key=GRACE_SETTING_KEY, value=str(clamped), updated_at=now))
    db.commit()
    return clamped


def compute_remaining_seconds(token: Token, now: Optional[datetime] = None) -> Optional[int]:
    if token.status != "called" or not token.no_show_deadline:
        return None
    now = now or utcnow()
    diff = (token.no_show_deadline - now).total_seconds()
    return max(0, int(diff))


def process_expired_no_shows(db: Session, now: Optional[datetime] = None) -> int:
    """
    Atomically marks all `called` tokens whose `no_show_deadline <= now` as `no_show`.
    Safe against concurrent calls, server restarts, and duplicate processing.
    """
    with queue_lock:
        now = now or utcnow()
        expired = (
            db.query(Token)
            .options(joinedload(Token.counter))
            .filter(
                Token.status == "called",
                Token.no_show_deadline.isnot(None),
                Token.no_show_deadline <= now,
            )
            .all()
        )
        if not expired:
            try:
                from .notifications import evaluate_called_warnings
                evaluate_called_warnings(db, now=now)
                db.commit()
            except Exception:
                pass
            return 0

        updated = 0
        affected_counters = set()
        for tok in expired:
            # Re-verify inside lock to prevent duplicate transitions
            if tok.status != "called" or not tok.no_show_deadline or tok.no_show_deadline > now:
                continue
            cname = tok.counter.name if tok.counter else "Counter"
            tok.status = "no_show"
            tok.no_show_at = now
            tok.completed_at = now
            tok.no_show_reason = "Grace period expired"
            db.add(
                Event(
                    token_id=tok.id,
                    type="no_show_auto",
                    reason=f"Automatic no-show at {cname}: Grace period expired",
                    created_at=now,
                )
            )
            try:
                from .notifications import notify_no_show_expired
                notify_no_show_expired(db, tok, now=now)
            except Exception:
                pass
            if tok.counter_id is not None:
                affected_counters.add(tok.counter_id)
            updated += 1

        try:
            from .notifications import evaluate_called_warnings, evaluate_queue_notifications
            evaluate_called_warnings(db, now=now)
            for cid in affected_counters:
                evaluate_queue_notifications(db, counter_id=cid, now=now)
        except Exception:
            pass

        if updated:
            db.commit()
        return updated
