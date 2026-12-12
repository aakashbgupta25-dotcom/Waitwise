from datetime import timedelta
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Counter, Service, Token, utcnow
from app.queue_logic import (
    call_next_for_counter,
    compute_token_position_and_wait,
    handle_counter_status_change,
    recommend_counter,
)
from app.seed import seed_database


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    seed_database(session, with_demo_activity=False)
    yield session
    session.close()


def test_eligibility_and_tiebreaker_keeps_flexible_counters_free(db):
    # Cash withdrawal (W) is served by C1 (2 services, speed 1.0) and C2 (1 service, speed 0.9)
    svc_w = db.query(Service).filter(Service.code == "W").first()
    rec = recommend_counter(db, svc_w.id)
    assert rec is not None
    assert rec.counter.name == "C2"

    # Even if C2 has 1 small token (within 2 min? Wait: 3*0.9=2.7 min vs C1 0 min -> C1 is >2 min faster!)
    # Let's check Cash deposit (D): C1 (2 services, speed 1.0) vs C3 (2 services, speed 1.1) -> C1
    svc_d = db.query(Service).filter(Service.code == "D").first()
    rec_d = recommend_counter(db, svc_d.id)
    assert rec_d is not None
    assert rec_d.counter.name == "C1"

    # Suppose C1 has 1 serving Cash withdrawal with ~1.5 min remaining, while C2 is idle (0 min wait).
    # Now Cash withdrawal recommendation must pick C2 (both lower wait AND fewer services).
    # What if C2 has a 2-min remaining withdrawal and C1 has 0-min wait? 2.0 <= 0 + 2.0 -> tie-breaker picks C2 (1 service < 2 services)!
    c2 = db.query(Counter).filter(Counter.name == "C2").first()
    now = utcnow()
    t = Token(
        number="W-900",
        service_id=svc_w.id,
        counter_id=c2.id,
        status="serving",
        created_at=now - timedelta(minutes=2),
        called_at=now - timedelta(minutes=1),
        started_at=now - timedelta(minutes=1),  # 3*0.9 - 1 = 1.7 min remaining <= 2.0 min!
    )
    db.add(t)
    db.commit()

    rec_w2 = recommend_counter(db, svc_w.id, now=now)
    assert rec_w2 is not None
    assert rec_w2.counter.name == "C2"
    assert "specialist" in rec_w2.reason.lower() or "multi-service" in rec_w2.reason.lower()


def test_fairness_priority_interleaving_and_30_min_escalation(db):
    svc_d = db.query(Service).filter(Service.code == "D").first()
    c1 = db.query(Counter).filter(Counter.name == "C1").first()
    now = utcnow()

    # Create R1, P1, P2, R2 at C1
    r1 = Token(number="D-001", service_id=svc_d.id, counter_id=c1.id, priority=False, status="waiting", created_at=now - timedelta(minutes=10))
    p1 = Token(number="D-002", service_id=svc_d.id, counter_id=c1.id, priority=True, status="waiting", created_at=now - timedelta(minutes=9))
    p2 = Token(number="D-003", service_id=svc_d.id, counter_id=c1.id, priority=True, status="waiting", created_at=now - timedelta(minutes=8))
    r2 = Token(number="D-004", service_id=svc_d.id, counter_id=c1.id, priority=False, status="waiting", created_at=now - timedelta(minutes=7))
    db.add_all([r1, p1, p2, r2])
    db.commit()

    # 1st call: P1 (since last_called_priority is False)
    first = call_next_for_counter(db, c1.id, now=now)
    assert first.number == "D-002"
    first.status = "completed"
    db.commit()

    # 2nd call: MUST be R1 (at most 1 priority before next regular!)
    second = call_next_for_counter(db, c1.id, now=now)
    assert second.number == "D-001"
    second.status = "completed"
    db.commit()

    # Now add a >30 min old regular token R_OLD
    r_old = Token(number="D-000", service_id=svc_d.id, counter_id=c1.id, priority=False, status="waiting", created_at=now - timedelta(minutes=35))
    db.add(r_old)
    db.commit()

    # 3rd call: MUST be R_OLD because >30 min waiting overrides even priority!
    third = call_next_for_counter(db, c1.id, now=now)
    assert third.number == "D-000"


def test_counter_pause_reassigns_in_arrival_order(db):
    svc_d = db.query(Service).filter(Service.code == "D").first()
    c1 = db.query(Counter).filter(Counter.name == "C1").first()
    now = utcnow()

    t1 = Token(number="D-010", service_id=svc_d.id, counter_id=c1.id, status="waiting", created_at=now - timedelta(minutes=5))
    t2 = Token(number="D-011", service_id=svc_d.id, counter_id=c1.id, status="waiting", created_at=now - timedelta(minutes=2))
    db.add_all([t1, t2])
    db.commit()

    c1.status = "paused"
    moved = handle_counter_status_change(db, c1, "open", "paused", now=now)
    db.commit()

    assert moved == 2
    db.refresh(t1)
    db.refresh(t2)
    # Only C3 also handles Cash deposit (D)
    c3 = db.query(Counter).filter(Counter.name == "C3").first()
    assert t1.counter_id == c3.id
    assert t2.counter_id == c3.id

    pos1, _, _ = compute_token_position_and_wait(db, t1, now=now)
    pos2, _, _ = compute_token_position_and_wait(db, t2, now=now)
    assert pos1 < pos2
