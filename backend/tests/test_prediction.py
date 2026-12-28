from datetime import timedelta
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


def test_prediction_invalid_empty_and_multiple_ahead(ctx):
    client, _ = ctx
    # Invalid token ID -> 404
    assert client.get("/predictions/99999").status_code == 404
    assert client.get("/predictions/NOPE-999").status_code == 404

    services = client.get("/services").json()
    deposit = next(s for s in services if s["code"] == "D")  # 4 min

    # Empty queue -> 0 ahead, 0 min wait, Low confidence (no historical data)
    t1 = client.post("/tokens", json={"service_id": deposit["id"], "walk_in": True}).json()
    p1 = client.get(f"/predictions/{t1['id']}").json()
    assert p1["token_number"] == t1["number"]
    assert p1["people_ahead"] == 0
    assert p1["estimated_wait_minutes"] == 0
    assert p1["confidence"] == "Low"
    assert p1["prediction_method"] == "Configured fallback"

    # Lookup by token number also works
    p1_by_num = client.get(f"/predictions/{t1['number']}").json()
    assert p1_by_num["token_id"] == t1["id"]

    # Add 2 more deposit tokens forced onto the same counter (C1)
    counters = client.get("/counters", headers=_auth_headers(client, "operator", "operator123")).json()
    c1 = next(c for c in counters if c["name"] == "C1")

    t2 = client.post("/tokens", json={"service_id": deposit["id"], "walk_in": True}).json()
    if t2["counter_id"] != c1["id"]:
        client.post(f"/tokens/{t2['id']}/reassign", json={"counter_id": c1["id"], "reason": "Group at C1"})

    t3 = client.post("/tokens", json={"service_id": deposit["id"], "walk_in": True}).json()
    if t3["counter_id"] != c1["id"]:
        client.post(f"/tokens/{t3['id']}/reassign", json={"counter_id": c1["id"], "reason": "Group at C1"})

    p3 = client.get(f"/predictions/{t3['id']}").json()
    assert p3["people_ahead"] == 2
    assert p3["estimated_wait_minutes"] == 8  # 2 * 4 min at C1 (speed 1.0)
    assert p3["estimated_wait_min"] < p3["estimated_wait_minutes"] <= p3["estimated_wait_max"]
    assert p3["confidence"] == "Medium"
    assert p3["prediction_method"] == "Live queue estimate"


def test_prediction_priority_and_recalculation_on_cancel_serve_complete(ctx):
    client, _ = ctx
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")  # C4 only (6 min)

    t_reg = client.post("/tokens", json={"service_id": doc["id"], "priority": False, "walk_in": True}).json()
    t_prio = client.post("/tokens", json={"service_id": doc["id"], "priority": True, "walk_in": True}).json()

    # Priority token moves ahead of regular token when counter last_called_priority is False
    p_prio = client.get(f"/predictions/{t_prio['id']}").json()
    p_reg = client.get(f"/predictions/{t_reg['id']}").json()
    assert p_prio["people_ahead"] == 0
    assert p_reg["people_ahead"] == 1
    assert p_reg["estimated_wait_minutes"] == 6

    # Cancel priority token -> regular token recalculates to 0 ahead
    assert client.post(f"/tokens/{t_prio['id']}/cancel").status_code == 200
    p_prio_cancelled = client.get(f"/predictions/{t_prio['id']}").json()
    assert p_prio_cancelled["status"] == "cancelled"
    assert p_prio_cancelled["estimated_wait_minutes"] == 0

    p_reg_after = client.get(f"/predictions/{t_reg['id']}").json()
    assert p_reg_after["people_ahead"] == 0
    assert p_reg_after["estimated_wait_minutes"] == 0

    # Call, start serving, and complete t_reg
    c4 = next(c for c in client.get("/counters", headers=op_headers).json() if c["name"] == "C4")
    assert client.post(f"/counters/{c4['id']}/next", headers=op_headers).status_code == 200
    assert client.post(f"/tokens/{t_reg['id']}/start", headers=op_headers).status_code == 200
    p_serving = client.get(f"/predictions/{t_reg['id']}").json()
    assert p_serving["status"] == "serving"
    assert p_serving["estimated_wait_minutes"] == 0

    assert client.post(f"/tokens/{t_reg['id']}/complete", headers=op_headers).status_code == 200
    p_done = client.get(f"/predictions/{t_reg['id']}").json()
    assert p_done["status"] == "completed"
    assert p_done["estimated_wait_minutes"] == 0


def test_prediction_paused_closed_unassigned_and_reopen(ctx):
    client, _ = ctx
    admin_headers = _auth_headers(client, "admin", "admin123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")  # Only C4
    counters = client.get("/counters", headers=admin_headers).json()
    c4 = next(c for c in counters if c["name"] == "C4")

    tok = client.post("/tokens", json={"service_id": doc["id"]}).json()
    assert tok["counter_id"] == c4["id"]

    # Pause C4 -> token becomes unassigned and no compatible counter is open
    assert client.patch(f"/counters/{c4['id']}", json={"status": "paused"}, headers=admin_headers).status_code == 200
    p_unavail = client.get(f"/predictions/{tok['id']}").json()
    assert p_unavail["available"] is False
    assert p_unavail["estimated_wait_minutes"] is None
    assert p_unavail["compatible_counters"] == []
    assert p_unavail["confidence"] == "Low"

    # Reopen C4 -> token reassigned and prediction becomes available again
    assert client.patch(f"/counters/{c4['id']}", json={"status": "open"}, headers=admin_headers).status_code == 200
    p_reopen = client.get(f"/predictions/{tok['id']}").json()
    assert p_reopen["available"] is True
    assert p_reopen["assigned_counter"] == "C4"
    assert p_reopen["estimated_wait_minutes"] == 0


def test_historical_service_duration_and_admin_overview_mae(ctx):
    client, SessionLocal = ctx

    # Auth enforcement on /predictions/overview
    assert client.get("/predictions/overview").status_code == 401
    op_headers = _auth_headers(client, "operator", "operator123")
    assert client.get("/predictions/overview", headers=op_headers).status_code == 403
    admin_headers = _auth_headers(client, "admin", "admin123")

    # Initially 0 evaluated samples -> MAE is None
    ov0 = client.get("/predictions/overview", headers=admin_headers).json()
    assert ov0["accuracy"]["has_sufficient_data"] is False
    assert ov0["accuracy"]["mae_minutes"] is None

    # Insert 5 valid completed tokens for Cash deposit (D) with ~10 min service duration
    # and stored predicted_wait_minutes vs actual_wait_minutes (diff = 2.0 min each -> MAE = 2.0)
    with SessionLocal() as db:
        svc_d = db.query(Service).filter(Service.code == "D").first()
        svc_d_id = svc_d.id
        c1 = db.query(Counter).filter(Counter.name == "C1").first()
        now = utcnow()
        for i in range(5):
            created = now - timedelta(minutes=40 + i * 5)
            started = created + timedelta(minutes=6)  # actual wait = 6.0 min
            completed = started + timedelta(minutes=10)  # actual service = 10.0 min
            db.add(
                Token(
                    number=f"D-90{i}",
                    service_id=svc_d.id,
                    counter_id=c1.id,
                    status="completed",
                    predicted_wait_minutes=8.0,  # abs error = |8 - 6| = 2.0 min
                    created_at=created,
                    called_at=started,
                    started_at=started,
                    completed_at=completed,
                )
            )
        # Also add a cancelled token with weird timestamps to verify it is excluded
        db.add(
            Token(
                number="D-999",
                service_id=svc_d.id,
                counter_id=c1.id,
                status="cancelled",
                predicted_wait_minutes=5.0,
                created_at=now - timedelta(minutes=20),
                completed_at=now - timedelta(minutes=19),
            )
        )
        db.commit()

    # Now create 2 new Deposit tokens -> 2nd token should use historical ~10 min avg and High confidence!
    t_first = client.post("/tokens", json={"service_id": svc_d_id, "walk_in": True}).json()
    t_second = client.post("/tokens", json={"service_id": svc_d_id, "walk_in": True}).json()
    if t_second["counter_id"] != t_first["counter_id"]:
        client.post(
            f"/tokens/{t_second['id']}/reassign",
            json={"counter_id": t_first["counter_id"], "reason": "Group for historical test"},
        )

    p_second = client.get(f"/predictions/{t_second['id']}").json()
    assert p_second["confidence"] == "High"
    assert p_second["prediction_method"] == "Historical + live queue"
    assert p_second["historical_sample_count"] == 5
    # Should reflect ~10 min historical average instead of 4 min default
    assert p_second["estimated_wait_minutes"] >= 9

    ov1 = client.get("/predictions/overview", headers=admin_headers).json()
    assert ov1["accuracy"]["evaluated_count"] == 5
    assert ov1["accuracy"]["has_sufficient_data"] is True
    assert ov1["accuracy"]["mae_minutes"] == 2.0
    assert ov1["accuracy"]["avg_predicted_minutes"] == 8.0
    assert ov1["accuracy"]["avg_actual_minutes"] == 6.0
