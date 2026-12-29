from datetime import timedelta
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Event, Token, utcnow
from app.no_show import process_expired_no_shows
from app.seed import seed_database


@pytest.fixture()
def ctx():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    seed_database(db, with_demo_activity=False)
    db.close()

    def override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, TestingSessionLocal
    app.dependency_overrides.clear()


def _auth_headers(client: TestClient, username: str, password: str) -> dict:
    res = client.post("/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_called_token_starts_90s_countdown_and_serves_before_expiry(ctx):
    client, SessionLocal = ctx
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")  # C4
    counters = client.get("/counters", headers=op_headers).json()
    c4 = next(c for c in counters if c["name"] == "C4")

    tok = client.post("/tokens", json={"service_id": doc["id"], "walk_in": True}).json()
    called = client.post(f"/counters/{c4['id']}/next", headers=op_headers).json()["token"]

    # 1. 90-second countdown started
    assert called["status"] == "called"
    assert called["no_show_deadline"] is not None
    assert 85 <= called["remaining_seconds"] <= 90
    event_types = [e["type"] for e in called["events"]]
    assert "called" in event_types
    assert "countdown_started" in event_types

    # 2. Serve before expiry -> never marked no-show even after 90s passes
    started = client.post(f"/tokens/{tok['id']}/start", headers=op_headers).json()
    assert started["status"] == "serving"
    assert started["remaining_seconds"] is None

    with SessionLocal() as db:
        assert process_expired_no_shows(db, now=utcnow() + timedelta(seconds=120)) == 0
    still_serving = client.get(f"/tokens/{tok['id']}").json()
    assert still_serving["status"] == "serving"


def test_auto_noshow_updates_queue_predictions_and_prevents_duplicates(ctx):
    client, SessionLocal = ctx
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")  # C4 (6 min)
    counters = client.get("/counters", headers=op_headers).json()
    c4 = next(c for c in counters if c["name"] == "C4")

    t1 = client.post("/tokens", json={"service_id": doc["id"], "walk_in": True}).json()
    t2 = client.post("/tokens", json={"service_id": doc["id"], "walk_in": True}).json()

    # Call t1 -> t2 has 1 ahead (~6 min wait)
    called_t1 = client.post(f"/counters/{c4['id']}/next", headers=op_headers).json()["token"]
    assert called_t1["id"] == t1["id"]
    p2_before = client.get(f"/predictions/{t2['id']}").json()
    assert p2_before["people_ahead"] == 0  # t1 is called, t2 is 1st in waiting queue
    assert p2_before["estimated_wait_minutes"] == 6  # remaining time of t1

    # 3 & 4. Simulate deadline passed (> 90s)
    with SessionLocal() as db:
        tok_row = db.query(Token).filter(Token.id == t1["id"]).first()
        tok_row.no_show_deadline = utcnow() - timedelta(seconds=2)
        db.commit()

        # 10 & 11. Duplicate / concurrent expiry calls process it exactly once
        first_count = process_expired_no_shows(db)
        second_count = process_expired_no_shows(db)
        assert first_count == 1
        assert second_count == 0

    t1_after = client.get(f"/tokens/{t1['id']}").json()
    assert t1_after["status"] == "no_show"
    assert t1_after["no_show_at"] is not None
    assert t1_after["no_show_reason"] == "Grace period expired"
    auto_events = [e for e in t1_after["events"] if e["type"] == "no_show_auto"]
    assert len(auto_events) == 1

    # 5 & 6. Queue and prediction update after no-show; next token can be called
    p2_after = client.get(f"/predictions/{t2['id']}").json()
    assert p2_after["estimated_wait_minutes"] == 0

    called_t2 = client.post(f"/counters/{c4['id']}/next", headers=op_headers).json()["token"]
    assert called_t2["id"] == t2["id"]


def test_recall_preserves_original_deadline_and_terminal_tokens_never_noshow(ctx):
    client, SessionLocal = ctx
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")
    counters = client.get("/counters", headers=op_headers).json()
    c4 = next(c for c in counters if c["name"] == "C4")

    # 7. Recall keeps original deadline unchanged
    t1 = client.post("/tokens", json={"service_id": doc["id"], "walk_in": True}).json()
    called = client.post(f"/counters/{c4['id']}/next", headers=op_headers).json()["token"]
    orig_deadline = called["no_show_deadline"]

    recalled = client.post(f"/tokens/{t1['id']}/recall", headers=op_headers).json()
    assert recalled["no_show_deadline"] == orig_deadline
    assert any(e["type"] == "recalled" for e in recalled["events"])

    # Complete t1 -> 8. Completed token is never marked no-show
    assert client.post(f"/tokens/{t1['id']}/complete", headers=op_headers).status_code == 200
    with SessionLocal() as db:
        tok_row = db.query(Token).filter(Token.id == t1["id"]).first()
        tok_row.no_show_deadline = utcnow() - timedelta(seconds=60)
        db.commit()
        assert process_expired_no_shows(db) == 0
    assert client.get(f"/tokens/{t1['id']}").json()["status"] == "completed"

    # 9. Cancelled token is never marked no-show
    t2 = client.post("/tokens", json={"service_id": doc["id"], "walk_in": True}).json()
    assert client.post(f"/tokens/{t2['id']}/cancel").status_code == 200
    with SessionLocal() as db:
        tok2 = db.query(Token).filter(Token.id == t2["id"]).first()
        tok2.no_show_deadline = utcnow() - timedelta(seconds=60)
        db.commit()
        assert process_expired_no_shows(db) == 0
    assert client.get(f"/tokens/{t2['id']}").json()["status"] == "cancelled"


def test_admin_grace_period_setting_and_persistence_across_restart(tmp_path):
    # 12 & 13. Custom admin grace-period settings & file-DB restart persistence
    db_file = tmp_path / "restart_test.db"
    url = f"sqlite:///{db_file}"

    engine1 = create_engine(url, connect_args={"check_same_thread": False})
    Session1 = sessionmaker(autocommit=False, autoflush=False, bind=engine1)
    Base.metadata.create_all(bind=engine1)
    with Session1() as db:
        seed_database(db, with_demo_activity=False)

    def override1():
        s = Session1()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override1
    with TestClient(app) as c1:
        adm_headers = _auth_headers(c1, "admin", "admin123")
        op_headers = _auth_headers(c1, "operator", "operator123")

        # Validation rejects < 15 or > 600
        assert c1.patch("/settings/no-show", json={"grace_period_seconds": 5}, headers=adm_headers).status_code == 422
        assert c1.patch("/settings/no-show", json={"grace_period_seconds": 900}, headers=adm_headers).status_code == 422
        # Operator cannot change setting (403)
        assert c1.patch("/settings/no-show", json={"grace_period_seconds": 45}, headers=op_headers).status_code == 403

        # Admin sets grace period to 30s
        upd = c1.patch("/settings/no-show", json={"grace_period_seconds": 30}, headers=adm_headers)
        assert upd.status_code == 200
        assert upd.json()["grace_period_seconds"] == 30

        svc_v = next(s for s in c1.get("/services").json() if s["code"] == "V")
        ctr_4 = next(c for c in c1.get("/counters", headers=op_headers).json() if c["name"] == "C4")
        tok = c1.post("/tokens", json={"service_id": svc_v["id"], "walk_in": True}).json()
        called = c1.post(f"/counters/{ctr_4['id']}/next", headers=op_headers).json()["token"]
        assert 25 <= called["remaining_seconds"] <= 30
        tok_id = tok["id"]
    app.dependency_overrides.clear()
    engine1.dispose()

    # Simulate server restart with a brand new SQLAlchemy engine & session on the same DB file
    engine2 = create_engine(url, connect_args={"check_same_thread": False})
    Session2 = sessionmaker(autocommit=False, autoflush=False, bind=engine2)
    with Session2() as db2:
        # Setting survived restart
        from app.no_show import get_grace_period_seconds
        assert get_grace_period_seconds(db2) == 30
        # Deadline survived restart and expires when time passes
        assert process_expired_no_shows(db2, now=utcnow() + timedelta(seconds=45)) == 1
        restarted_tok = db2.query(Token).filter(Token.id == tok_id).first()
        assert restarted_tok.status == "no_show"
        assert restarted_tok.no_show_reason == "Grace period expired"
    engine2.dispose()
