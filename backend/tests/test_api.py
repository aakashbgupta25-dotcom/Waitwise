from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.seed import seed_database


@pytest.fixture()
def client():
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
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _auth_headers(client: TestClient, username: str, password: str) -> dict:
    res = client.post("/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_full_token_lifecycle_and_duplicate_device_guard(client):
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    assert len(services) == 4
    deposit = next(s for s in services if s["code"] == "D")

    # Create token with device_id (public customer route)
    r1 = client.post("/tokens", json={"service_id": deposit["id"], "priority": False, "device_id": "phone-123"})
    assert r1.status_code == 200
    t1 = r1.json()
    assert t1["number"] == "D-001"
    assert t1["counter_name"] == "C1"
    assert t1["existing_token_reused"] is False

    # Same device + same service returns existing token
    r2 = client.post("/tokens", json={"service_id": deposit["id"], "priority": False, "device_id": "phone-123"})
    assert r2.status_code == 200
    t2 = r2.json()
    assert t2["id"] == t1["id"]
    assert t2["existing_token_reused"] is True

    # Operator at C1 calls next -> D-001
    c1 = next(c for c in client.get("/counters", headers=op_headers).json() if c["name"] == "C1")
    nxt = client.post(f"/counters/{c1['id']}/next", headers=op_headers).json()
    assert nxt["token"]["number"] == "D-001"
    assert nxt["token"]["status"] == "called"

    # Recall, start, complete
    assert client.post(f"/tokens/{t1['id']}/recall", headers=op_headers).status_code == 200
    started = client.post(f"/tokens/{t1['id']}/start", headers=op_headers).json()
    assert started["status"] == "serving"
    completed = client.post(f"/tokens/{t1['id']}/complete", headers=op_headers).json()
    assert completed["status"] == "completed"


def test_override_rejects_incompatible_counter_and_accepts_compatible(client):
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    deposit = next(s for s in services if s["code"] == "D")
    counters = client.get("/counters", headers=op_headers).json()
    c2 = next(c for c in counters if c["name"] == "C2")  # W only
    c3 = next(c for c in counters if c["name"] == "C3")  # D and A

    tok = client.post("/tokens", json={"service_id": deposit["id"]}).json()

    # Incompatible override -> 400
    bad = client.post(f"/tokens/{tok['id']}/reassign", json={"counter_id": c2["id"], "reason": "Try C2"})
    assert bad.status_code == 400

    # Compatible override -> 200
    good = client.post(f"/tokens/{tok['id']}/reassign", json={"counter_id": c3["id"], "reason": "Customer requested C3"})
    assert good.status_code == 200
    assert good.json()["counter_name"] == "C3"


def test_unavailable_service_returns_helpdesk_message(client):
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")
    counters = client.get("/counters", headers=op_headers).json()
    c4 = next(c for c in counters if c["name"] == "C4")  # Only counter for V

    # Close C4
    assert client.patch(f"/counters/{c4['id']}", json={"status": "closed"}, headers=op_headers).status_code == 200

    # Try creating token for V
    resp = client.post("/tokens", json={"service_id": doc["id"]})
    assert resp.status_code == 409
    assert "help desk" in resp.json()["detail"].lower()


def test_dashboard_forecast_and_simulation(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    dash = client.get("/dashboard", headers=admin_headers)
    assert dash.status_code == 200
    assert dash.json()["branch_name"] == "Civic Central Branch"

    fc = client.get("/forecast", headers=admin_headers)
    assert fc.status_code == 200
    assert fc.json()["simulated"] is True
    assert len(fc.json()["next_4_hours"]) == 4

    sim = client.post(
        "/simulate",
        json={"num_customers": 80, "arrival_pattern": "morning_rush", "seed": 42},
        headers=admin_headers,
    )
    assert sim.status_code == 200
    data = sim.json()
    assert len(data["metrics"]) == 3
    for m in data["metrics"]:
        assert m["incompatible_assignments"] == 0

    net = client.get("/network-info")
    assert net.status_code == 200
    assert "lan_ip" in net.json()


def test_cancel_recalculates_positions_and_noshow_frees_counter(client):
    op_headers = _auth_headers(client, "operator", "operator123")
    services = client.get("/services").json()
    withdrawal = next(s for s in services if s["code"] == "W")
    counters = client.get("/counters", headers=op_headers).json()
    c2 = next(c for c in counters if c["name"] == "C2")  # W specialist

    # Create two W tokens routed to C2 (1st) and C1 or C2
    t1 = client.post("/tokens", json={"service_id": withdrawal["id"], "walk_in": True}).json()
    # Force a second token onto C2 by overriding or creating when C2 is shortest
    t2 = client.post("/tokens", json={"service_id": withdrawal["id"], "walk_in": True}).json()
    if t2["counter_id"] != c2["id"]:
        t2 = client.post(
            f"/tokens/{t2['id']}/reassign",
            json={"counter_id": c2["id"], "reason": "Test queue ordering"},
        ).json()

    assert t2["ahead_count"] == 1

    # Cancel t1 -> t2 moves to front (ahead_count == 0)
    assert client.post(f"/tokens/{t1['id']}/cancel").status_code == 200
    t2_after = client.get(f"/tokens/{t2['id']}").json()
    assert t2_after["ahead_count"] == 0

    # Call t2 at C2 -> double call while called must fail with 400
    called = client.post(f"/counters/{c2['id']}/next", headers=op_headers).json()
    assert called["token"]["id"] == t2["id"]
    double_call = client.post(f"/counters/{c2['id']}/next", headers=op_headers)
    assert double_call.status_code == 400

    # Mark no-show -> counter is free again
    ns = client.post(f"/tokens/{t2['id']}/no-show", headers=op_headers).json()
    assert ns["status"] == "no_show"
    empty_next = client.post(f"/counters/{c2['id']}/next", headers=op_headers).json()
    assert empty_next["token"] is None


def test_unassigned_recovery_and_settings_crud(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    services = client.get("/services").json()
    doc = next(s for s in services if s["code"] == "V")
    counters = client.get("/counters", headers=admin_headers).json()
    c4 = next(c for c in counters if c["name"] == "C4")  # Only counter for V

    tok = client.post("/tokens", json={"service_id": doc["id"]}).json()
    assert tok["counter_id"] == c4["id"]

    # Pause C4 -> token becomes unassigned and dashboard flags alert
    assert client.patch(f"/counters/{c4['id']}", json={"status": "paused"}, headers=admin_headers).status_code == 200
    tok_paused = client.get(f"/tokens/{tok['id']}").json()
    assert tok_paused["counter_id"] is None

    dash = client.get("/dashboard", headers=admin_headers).json()
    assert any(a["id"] == "alert-unassigned" for a in dash["alerts"])

    # Reopen C4 -> unassigned token automatically reassigned back to C4
    assert client.patch(f"/counters/{c4['id']}", json={"status": "open"}, headers=admin_headers).status_code == 200
    tok_reopened = client.get(f"/tokens/{tok['id']}").json()
    assert tok_reopened["counter_id"] == c4["id"]

    # Settings CRUD: add service + add counter
    new_svc = client.post(
        "/services",
        json={"code": "L", "name": "Loan desk", "default_minutes": 10},
        headers=admin_headers,
    )
    assert new_svc.status_code == 200
    new_ctr = client.post(
        "/counters",
        json={"name": "C5", "status": "open", "speed_factor": 1.0, "service_ids": [new_svc.json()["id"]]},
        headers=admin_headers,
    )
    assert new_ctr.status_code == 200
    assert new_ctr.json()["name"] == "C5"
