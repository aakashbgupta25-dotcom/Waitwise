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


def test_unauthenticated_protected_routes_return_401(client):
    assert client.get("/counters").status_code == 401
    assert client.get("/dashboard").status_code == 401
    assert client.get("/forecast").status_code == 401
    assert client.get("/display").status_code == 401
    assert client.post("/simulate", json={"num_customers": 50, "arrival_pattern": "steady", "seed": 1}).status_code == 401


def test_customer_routes_do_not_require_login(client):
    services = client.get("/services")
    assert services.status_code == 200
    first_id = services.json()[0]["id"]
    tok = client.post("/tokens", json={"service_id": first_id})
    assert tok.status_code == 200
    tid = tok.json()["id"]
    assert client.get(f"/tokens/{tid}").status_code == 200


def test_role_based_access_control(client):
    # Invalid password rejected
    bad = client.post("/auth/login", json={"username": "admin", "password": "wrong"})
    assert bad.status_code == 401

    # Display role can access /display, but not /counters or /dashboard
    disp_login = client.post("/auth/login", json={"username": "display", "password": "display123"})
    assert disp_login.status_code == 200
    disp_headers = {"Authorization": f"Bearer {disp_login.json()['access_token']}"}
    assert client.get("/display", headers=disp_headers).status_code == 200
    assert client.get("/counters", headers=disp_headers).status_code == 403
    assert client.get("/dashboard", headers=disp_headers).status_code == 403

    # Operator role can access /counters and /display, but not /dashboard
    op_login = client.post("/auth/login", json={"username": "operator", "password": "operator123"})
    assert op_login.status_code == 200
    op_headers = {"Authorization": f"Bearer {op_login.json()['access_token']}"}
    assert client.get("/counters", headers=op_headers).status_code == 200
    assert client.get("/display", headers=op_headers).status_code == 200
    assert client.get("/dashboard", headers=op_headers).status_code == 403

    # Admin role can access all protected routes
    adm_login = client.post("/auth/login", json={"username": "admin", "password": "admin123"})
    assert adm_login.status_code == 200
    adm_headers = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}
    assert client.get("/auth/me", headers=adm_headers).status_code == 200
    assert client.get("/counters", headers=adm_headers).status_code == 200
    assert client.get("/dashboard", headers=adm_headers).status_code == 200
    assert client.get("/display", headers=adm_headers).status_code == 200
