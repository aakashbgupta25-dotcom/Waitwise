from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Counter, Service, Token, utcnow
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


def _get_counter_card(heatmap_json: dict, name: str) -> dict:
    return next(c for c in heatmap_json["counters"] if c["counter_name"] == name)


def test_heatmap_auth_and_idle_empty_counters(ctx):
    client, _ = ctx
    # Unauthenticated -> 401
    assert client.get("/heatmap").status_code == 401

    # Display role -> 403
    disp_headers = _auth_headers(client, "display", "display123")
    assert client.get("/heatmap", headers=disp_headers).status_code == 403

    # Scenario 1: Counter with no waiting customers -> Idle (0), is_available=True
    admin_headers = _auth_headers(client, "admin", "admin123")
    res = client.get("/heatmap", headers=admin_headers)
    assert res.status_code == 200
    data = res.json()
    assert len(data["counters"]) == 4
    for ctr in data["counters"]:
        assert ctr["waiting_count"] == 0
        assert ctr["estimated_wait_minutes"] == 0.0
        assert ctr["load_score"] == 0
        assert ctr["load_category"] == "Idle"
        assert ctr["is_available"] is True
        assert len(ctr["supported_services"]) >= 1


def test_heatmap_low_medium_and_high_queues(ctx):
    client, SessionLocal = ctx
    admin_headers = _auth_headers(client, "admin", "admin123")

    with SessionLocal() as db:
        svc_w = db.query(Service).filter(Service.code == "W").first()  # 3 min
        svc_a = db.query(Service).filter(Service.code == "A").first()  # 8 min
        c2 = db.query(Counter).filter(Counter.name == "C2").first()  # speed 0.9
        c3 = db.query(Counter).filter(Counter.name == "C3").first()  # speed 1.1
        c4 = db.query(Counter).filter(Counter.name == "C4").first()  # speed 1.0
        now = utcnow()

        # Scenario 2: Low queue on C2 -> 1 waiting W token (2.7 min)
        db.add(Token(number="W-101", service_id=svc_w.id, counter_id=c2.id, status="waiting", created_at=now))

        # Scenario 3: Medium queue on C3 -> 3 waiting A tokens (~26.4 min, 3 waiting -> ~55+17.5 = 73? Let's use 2 waiting A tokens: 17.6m + 2 tokens -> 38.7 + 11.7 = 50)
        db.add(Token(number="A-201", service_id=svc_a.id, counter_id=c3.id, status="waiting", created_at=now))
        db.add(Token(number="A-202", service_id=svc_a.id, counter_id=c3.id, status="waiting", created_at=now))

        # Scenario 4: High queue on C4 -> 5 waiting A tokens (40m wait, 5 waiting)
        for i in range(5):
            db.add(Token(number=f"A-30{i}", service_id=svc_a.id, counter_id=c4.id, status="waiting", created_at=now))
        db.commit()

    hm = client.get("/heatmap", headers=admin_headers).json()

    c1_card = _get_counter_card(hm, "C1")
    c2_card = _get_counter_card(hm, "C2")
    c3_card = _get_counter_card(hm, "C3")
    c4_card = _get_counter_card(hm, "C4")

    assert c1_card["load_category"] == "Idle"
    assert c2_card["load_category"] == "Low Load"
    assert 1 <= c2_card["load_score"] <= hm["thresholds"]["low_max"]

    assert c3_card["load_category"] == "Medium Load"
    assert hm["thresholds"]["low_max"] < c3_card["load_score"] <= hm["thresholds"]["medium_max"]

    assert c4_card["load_category"] == "High Load"
    assert c4_card["load_score"] > hm["thresholds"]["medium_max"]
    assert c4_card["load_score"] <= 100


def test_heatmap_paused_and_unavailable_counters_never_idle(ctx):
    client, _ = ctx
    admin_headers = _auth_headers(client, "admin", "admin123")
    counters = client.get("/counters", headers=admin_headers).json()
    c1 = next(c for c in counters if c["name"] == "C1")
    c2 = next(c for c in counters if c["name"] == "C2")
    c3 = next(c for c in counters if c["name"] == "C3")

    # Scenario 5: Paused counter (with 0 waiting) -> Unavailable, NOT Idle
    assert client.patch(f"/counters/{c1['id']}", json={"status": "paused"}, headers=admin_headers).status_code == 200
    # Scenario 6a: Closed counter (with 0 waiting) -> Unavailable, NOT Idle
    assert client.patch(f"/counters/{c2['id']}", json={"status": "closed"}, headers=admin_headers).status_code == 200
    # Scenario 6b: Open counter with 0 supported services -> Unavailable
    assert client.patch(f"/counters/{c3['id']}", json={"service_ids": []}, headers=admin_headers).status_code == 200

    hm = client.get("/heatmap", headers=admin_headers).json()
    for name in ("C1", "C2", "C3"):
        card = _get_counter_card(hm, name)
        assert card["load_category"] == "Unavailable"
        assert card["is_available"] is False
        assert card["load_score"] == 0

    # Scenario 10: Reopen C1 -> immediately becomes Idle again
    assert client.patch(f"/counters/{c1['id']}", json={"status": "open"}, headers=admin_headers).status_code == 200
    hm_after = client.get("/heatmap", headers=admin_headers).json()
    c1_after = _get_counter_card(hm_after, "C1")
    assert c1_after["load_category"] == "Idle"
    assert c1_after["is_available"] is True


def test_heatmap_updates_on_completion_cancellation_and_reassignment(ctx):
    client, _ = ctx
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    deposit = next(s for s in services if s["code"] == "D")
    counters = client.get("/counters", headers=op_headers).json()
    c1 = next(c for c in counters if c["name"] == "C1")
    c3 = next(c for c in counters if c["name"] == "C3")

    # Create two deposit tokens (routed to C1 initially)
    t1 = client.post("/tokens", json={"service_id": deposit["id"], "walk_in": True}).json()
    t2 = client.post("/tokens", json={"service_id": deposit["id"], "walk_in": True}).json()
    if t2["counter_id"] != c1["id"]:
        t2 = client.post(
            f"/tokens/{t2['id']}/reassign",
            json={"counter_id": c1["id"], "reason": "Group at C1 for test"},
        ).json()

    hm_initial = client.get("/heatmap", headers=op_headers).json()
    c1_initial = _get_counter_card(hm_initial, "C1")
    c3_initial = _get_counter_card(hm_initial, "C3")
    assert c1_initial["waiting_count"] == 2
    assert c1_initial["load_score"] > 0
    assert c3_initial["waiting_count"] == 0

    # Scenario 9: Reassign t2 from C1 to C3
    assert client.post(
        f"/tokens/{t2['id']}/reassign",
        json={"counter_id": c3["id"], "reason": "Balance counter load"},
    ).status_code == 200
    hm_reassigned = client.get("/heatmap", headers=op_headers).json()
    c1_after_reassign = _get_counter_card(hm_reassigned, "C1")
    c3_after_reassign = _get_counter_card(hm_reassigned, "C3")
    assert c1_after_reassign["waiting_count"] == 1
    assert c1_after_reassign["load_score"] < c1_initial["load_score"]
    assert c3_after_reassign["waiting_count"] == 1
    assert c3_after_reassign["load_score"] > 0

    # Scenario 8: Cancel t2 at C3 -> C3 drops back to Idle (0)
    assert client.post(f"/tokens/{t2['id']}/cancel").status_code == 200
    hm_cancelled = client.get("/heatmap", headers=op_headers).json()
    c3_after_cancel = _get_counter_card(hm_cancelled, "C3")
    assert c3_after_cancel["waiting_count"] == 0
    assert c3_after_cancel["load_score"] == 0
    assert c3_after_cancel["load_category"] == "Idle"

    # Scenario 7: Call, start, and complete t1 at C1 -> C1 drops to Idle (0)
    assert client.post(f"/counters/{c1['id']}/next", headers=op_headers).status_code == 200
    assert client.post(f"/tokens/{t1['id']}/start", headers=op_headers).status_code == 200
    hm_serving = client.get("/heatmap", headers=op_headers).json()
    c1_serving = _get_counter_card(hm_serving, "C1")
    assert c1_serving["has_active_token"] is True
    assert c1_serving["load_score"] > 0

    assert client.post(f"/tokens/{t1['id']}/complete", headers=op_headers).status_code == 200
    hm_completed = client.get("/heatmap", headers=op_headers).json()
    c1_completed = _get_counter_card(hm_completed, "C1")
    assert c1_completed["waiting_count"] == 0
    assert c1_completed["has_active_token"] is False
    assert c1_completed["load_score"] == 0
    assert c1_completed["load_category"] == "Idle"
