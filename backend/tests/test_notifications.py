from datetime import timedelta
from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Counter, Notification, PushSubscription, Service, Token, utcnow
from app.no_show import process_expired_no_shows
from app import notifications as notif_mod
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


def _login(client: TestClient, username: str, password: str) -> dict:
    res = client.post("/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _create_token(client: TestClient, service_id: int = 1, priority: bool = False):
    res = client.post(
        "/tokens",
        json={"service_id": service_id, "priority": priority, "walk_in": True},
    )
    assert res.status_code == 200
    data = res.json()
    return data, {"X-Customer-Token": data["customer_access_token"]}


def test_1_token_created_notification_and_persistence(ctx):
    client, SessionLocal = ctx
    tok, cust_headers = _create_token(client, service_id=1)

    res = client.get(f"/notifications/{tok['id']}", headers=cust_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["token_id"] == tok["id"]
    assert body["unread_count"] >= 1
    created = [n for n in body["notifications"] if n["event_type"] == "token_created"]
    assert len(created) == 1
    assert tok["number"] in created[0]["message"]
    assert created[0]["is_read"] is False

    # Persistence check in a fresh DB session
    db = SessionLocal()
    try:
        persisted = db.query(Notification).filter(Notification.token_id == tok["id"]).all()
        assert any(n.event_type == "token_created" for n in persisted)
    finally:
        db.close()


def test_2_turn_approaching_and_deduplication(ctx):
    client, SessionLocal = ctx
    admin_headers = _login(client, "admin", "admin123")
    # Pause C2/C3/C4 so all tokens go to C1 deterministically
    counters = client.get("/counters", headers=admin_headers).json()
    for c in counters:
        if c["name"] != "C1":
            client.patch(f"/counters/{c['id']}", json={"status": "paused"}, headers=admin_headers)
    c1 = next(c for c in counters if c["name"] == "C1")

    t1, _ = _create_token(client, service_id=1)
    t2, _ = _create_token(client, service_id=1)
    t3, h3 = _create_token(client, service_id=1)
    t4, h4 = _create_token(client, service_id=1)

    # t3 has 2 people ahead (t1, t2) -> turn_approaching should fire
    res3 = client.get(f"/notifications/{t3['id']}", headers=h3).json()
    assert any(n["event_type"] == "turn_approaching" for n in res3["notifications"])

    # t4 has 3 people ahead -> no turn_approaching yet
    res4 = client.get(f"/notifications/{t4['id']}", headers=h4).json()
    assert not any(n["event_type"] == "turn_approaching" for n in res4["notifications"])

    # Call t1 -> t4 now has 2 people ahead -> turn_approaching fires once
    assert client.post(f"/counters/{c1['id']}/next", headers=admin_headers).status_code == 200
    res4_after = client.get(f"/notifications/{t4['id']}", headers=h4).json()
    approaching_4 = [n for n in res4_after["notifications"] if n["event_type"] == "turn_approaching"]
    assert len(approaching_4) == 1

    # Evaluating again does not duplicate turn_approaching
    db = SessionLocal()
    try:
        notif_mod.evaluate_queue_notifications(db, counter_id=c1["id"])
        db.commit()
        count = (
            db.query(Notification)
            .filter(Notification.token_id == t4["id"], Notification.event_type == "turn_approaching")
            .count()
        )
        assert count == 1
    finally:
        db.close()


def test_3_token_called_uses_configured_grace_period(ctx):
    client, _ = ctx
    admin_headers = _login(client, "admin", "admin123")
    op_headers = _login(client, "operator", "operator123")

    client.patch("/settings/no-show", json={"grace_period_seconds": 120}, headers=admin_headers)
    tok, cust_headers = _create_token(client, service_id=1)

    res = client.post(f"/counters/{tok['counter_id']}/next", headers=op_headers)
    assert res.status_code == 200

    notifs = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    called = [n for n in notifs if n["event_type"] == "token_called"]
    assert len(called) == 1
    assert "120 seconds" in called[0]["message"]


def test_4_counter_changed_notification_and_same_counter_noop(ctx):
    client, SessionLocal = ctx
    admin_headers = _login(client, "admin", "admin123")
    tok, cust_headers = _create_token(client, service_id=1)
    counters = client.get("/counters", headers=admin_headers).json()
    other = next(
        c for c in counters
        if c["id"] != tok["counter_id"] and c["status"] == "open"
        and any(s["id"] == tok["service_id"] for s in c["services"])
    )

    # Reassign to another counter
    res = client.post(
        f"/tokens/{tok['id']}/reassign",
        json={"counter_id": other["id"], "reason": "Customer requested"},
    )
    assert res.status_code == 200

    notifs = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    changed = [n for n in notifs if n["event_type"] == "counter_changed"]
    assert len(changed) == 1
    assert other["name"] in changed[0]["message"]

    # Calling notify_counter_changed with same counter must not create another notification
    db = SessionLocal()
    try:
        db_tok = db.query(Token).filter(Token.id == tok["id"]).first()
        notif_mod.notify_counter_changed(db, db_tok, other["id"], other["id"], other["name"])
        db.commit()
        count = (
            db.query(Notification)
            .filter(Notification.token_id == tok["id"], Notification.event_type == "counter_changed")
            .count()
        )
        assert count == 1
    finally:
        db.close()


def test_5_and_6_wait_increased_and_wait_reduced_notifications(ctx):
    client, SessionLocal = ctx
    admin_headers = _login(client, "admin", "admin123")
    counters = client.get("/counters", headers=admin_headers).json()
    for c in counters:
        if c["name"] != "C1":
            client.patch(f"/counters/{c['id']}", json={"status": "paused"}, headers=admin_headers)
    c1 = next(c for c in counters if c["name"] == "C1")

    tok, cust_headers = _create_token(client, service_id=1)

    # Simulate wait time increasing by >= 5 min via priority arrivals
    db = SessionLocal()
    try:
        db.query(Service).filter(Service.id == 1).update({"default_minutes": 5})
        db_tok = db.query(Token).filter(Token.id == tok["id"]).first()
        db_tok.last_notified_wait_minutes = 0.0
        db.commit()
    finally:
        db.close()

    # Add 3 priority tokens ahead on C1 so wait jumps by >= 5 min
    _create_token(client, service_id=1, priority=True)
    _create_token(client, service_id=1, priority=True)
    _create_token(client, service_id=1, priority=True)

    notifs = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    assert any(n["event_type"] == "wait_increased" for n in notifs)

    # Now set baseline high so next evaluation detects wait_reduced (>= 5 min drop)
    db = SessionLocal()
    try:
        db_tok = db.query(Token).filter(Token.id == tok["id"]).first()
        db_tok.last_notified_wait_minutes = 30.0
        db.commit()
        notif_mod.evaluate_queue_notifications(db, counter_id=c1["id"])
        db.commit()
    finally:
        db.close()

    notifs_after = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    assert any(n["event_type"] == "wait_reduced" for n in notifs_after)


def test_7_and_8_no_show_warning_and_automatic_no_show_notification(ctx):
    client, SessionLocal = ctx
    op_headers = _login(client, "operator", "operator123")
    tok, cust_headers = _create_token(client, service_id=1)
    client.post(f"/counters/{tok['counter_id']}/next", headers=op_headers)

    # Move deadline to 20s from now -> triggers no_show_warning once
    db = SessionLocal()
    try:
        now = utcnow()
        db_tok = db.query(Token).filter(Token.id == tok["id"]).first()
        db_tok.no_show_deadline = now + timedelta(seconds=20)
        db.commit()

        process_expired_no_shows(db, now=now)
        process_expired_no_shows(db, now=now + timedelta(seconds=1))
    finally:
        db.close()

    notifs = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    warnings = [n for n in notifs if n["event_type"] == "no_show_warning"]
    assert len(warnings) == 1

    # Advance past deadline -> automatic no-show fires no_show_expired
    db = SessionLocal()
    try:
        future = utcnow() + timedelta(seconds=100)
        db_tok = db.query(Token).filter(Token.id == tok["id"]).first()
        db_tok.no_show_deadline = future - timedelta(seconds=1)
        db.commit()
        assert process_expired_no_shows(db, now=future) == 1
    finally:
        db.close()

    notifs_after = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    expired_notifs = [n for n in notifs_after if n["event_type"] == "no_show_expired"]
    assert len(expired_notifs) == 1


def test_9_and_10_service_started_and_completed_notifications(ctx):
    client, _ = ctx
    op_headers = _login(client, "operator", "operator123")
    tok, cust_headers = _create_token(client, service_id=1)

    client.post(f"/counters/{tok['counter_id']}/next", headers=op_headers)
    assert client.post(f"/tokens/{tok['id']}/start", headers=op_headers).status_code == 200
    assert client.post(f"/tokens/{tok['id']}/complete", headers=op_headers).status_code == 200

    notifs = client.get(f"/notifications/{tok['id']}", headers=cust_headers).json()["notifications"]
    types = {n["event_type"] for n in notifs}
    assert "service_started" in types
    assert "service_completed" in types


def test_11_to_16_read_actions_invalid_token_and_cross_customer_security(ctx):
    client, _ = ctx
    t1, h1 = _create_token(client, service_id=1)
    t2, h2 = _create_token(client, service_id=1)

    # Cross-customer access blocked (403)
    assert client.get(f"/notifications/{t1['id']}", headers=h2).status_code == 403
    assert client.get(f"/notifications/{t1['id']}").status_code == 403

    # Invalid token returns 404
    assert client.get("/notifications/999999", headers=h1).status_code == 404

    # Mark one read
    list1 = client.get(f"/notifications/{t1['id']}", headers=h1).json()
    first_id = list1["notifications"][0]["id"]
    # Cross-customer cannot mark t1's notification read
    assert client.patch(f"/notifications/{first_id}/read", headers=h2).status_code == 403
    mark_res = client.patch(f"/notifications/{first_id}/read", headers=h1)
    assert mark_res.status_code == 200
    assert mark_res.json()["is_read"] is True

    # Mark all read
    mark_all = client.post(f"/notifications/read-all/{t1['id']}", headers=h1)
    assert mark_all.status_code == 200
    after = client.get(f"/notifications/{t1['id']}", headers=h1).json()
    assert after["unread_count"] == 0


def test_17_and_18_invalid_push_subscription_and_delivery_failure_handling(ctx, monkeypatch):
    client, SessionLocal = ctx
    tok, cust_headers = _create_token(client, service_id=1)

    # Invalid non-HTTPS endpoint -> 400
    bad_url = client.post(
        "/notifications/subscribe",
        json={"token_id": tok["id"], "endpoint": "http://insecure.example/sub", "keys": {"p256dh": "a", "auth": "b"}},
        headers=cust_headers,
    )
    assert bad_url.status_code == 400

    # Missing keys -> 400
    bad_keys = client.post(
        "/notifications/subscribe",
        json={"token_id": tok["id"], "endpoint": "https://push.example.com/sub/1"},
        headers=cust_headers,
    )
    assert bad_keys.status_code == 400

    # Valid subscription
    good = client.post(
        "/notifications/subscribe",
        json={
            "token_id": tok["id"],
            "endpoint": "https://push.example.com/sub/valid",
            "keys": {"p256dh": "BTestKey", "auth": "ATestAuth"},
        },
        headers=cust_headers,
    )
    assert good.status_code == 200
    assert good.json()["subscribed"] is True

    # Simulate VAPID configured + failing push HTTP response (410 Gone -> deactivated, status=failed)
    monkeypatch.setattr(notif_mod, "is_vapid_configured", lambda: True)
    monkeypatch.setattr(notif_mod, "_encrypt_webpush_payload", lambda *a, **kw: b"enc")
    monkeypatch.setattr(notif_mod, "_build_vapid_headers", lambda *a, **kw: {"Authorization": "vapid t=x, k=y"})

    class _FakeResp:
        status_code = 410

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: _FakeResp())

    # Trigger an operator action (call next) -> push fails gracefully, token operation STILL succeeds
    op_headers = _login(client, "operator", "operator123")
    call_res = client.post(f"/counters/{tok['counter_id']}/next", headers=op_headers)
    assert call_res.status_code == 200
    assert call_res.json()["token"]["status"] == "called"

    db = SessionLocal()
    try:
        sub = db.query(PushSubscription).filter(PushSubscription.token_id == tok["id"]).first()
        assert sub.is_active is False
        called_notif = (
            db.query(Notification)
            .filter(Notification.token_id == tok["id"], Notification.event_type == "token_called")
            .first()
        )
        assert called_notif is not None
        assert called_notif.push_status == "failed"
    finally:
        db.close()

    # Admin analytics returns real counts without error
    admin_headers = _login(client, "admin", "admin123")
    analytics = client.get("/notifications/analytics", headers=admin_headers)
    assert analytics.status_code == 200
    assert analytics.json()["push_failed_count"] >= 1
