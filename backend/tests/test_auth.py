import base64
import hashlib
import hmac
import json
import time

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.auth import AUTH_SECRET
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


def _make_signed_token(username: str, role: str, exp: int) -> str:
    payload = {"sub": username, "role": role, "name": username.title(), "exp": exp}
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(AUTH_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def test_unauthenticated_protected_routes_return_401(client):
    assert client.get("/counters").status_code == 401
    assert client.get("/dashboard").status_code == 401
    assert client.get("/heatmap").status_code == 401
    assert client.get("/forecast").status_code == 401
    assert client.get("/display").status_code == 401
    assert client.post("/simulate", json={"num_customers": 50, "arrival_pattern": "steady", "seed": 1}).status_code == 401


def test_invalid_and_expired_tokens_return_401(client):
    # Malformed token without dot
    assert client.get("/heatmap", headers={"Authorization": "Bearer not-a-valid-token"}).status_code == 401
    # Tampered signature
    assert client.get("/heatmap", headers={"Authorization": "Bearer eyJzdWIiOiJhZG1pbiJ9.deadbeef"}).status_code == 401
    # Non-Bearer scheme
    assert client.get("/heatmap", headers={"Authorization": "Basic YWRtaW46YWRtaW4="}).status_code == 401
    # Expired signed token
    expired = _make_signed_token("admin", "admin", int(time.time()) - 60)
    res = client.get("/heatmap", headers={"Authorization": f"Bearer {expired}"})
    assert res.status_code == 401
    assert "expired" in res.json()["detail"].lower()


def test_customer_routes_do_not_require_login(client):
    services = client.get("/services")
    assert services.status_code == 200
    first_id = services.json()[0]["id"]
    tok = client.post("/tokens", json={"service_id": first_id})
    assert tok.status_code == 200
    tid = tok.json()["id"]
    assert client.get(f"/tokens/{tid}").status_code == 200


def test_role_based_access_control_and_login_bearer_token(client):
    # Invalid password rejected
    bad = client.post("/auth/login", json={"username": "admin", "password": "wrong"})
    assert bad.status_code == 401

    # Display role can access /display, but not /counters, /dashboard, or /heatmap
    disp_login = client.post("/auth/login", json={"username": "display", "password": "display123"})
    assert disp_login.status_code == 200
    assert disp_login.json()["token_type"] == "bearer"
    disp_headers = {"Authorization": f"Bearer {disp_login.json()['access_token']}"}
    assert client.get("/display", headers=disp_headers).status_code == 200
    assert client.get("/counters", headers=disp_headers).status_code == 403
    assert client.get("/dashboard", headers=disp_headers).status_code == 403
    assert client.get("/heatmap", headers=disp_headers).status_code == 403

    # Operator role can access /counters, /heatmap, and /display, but not /dashboard
    op_login = client.post("/auth/login", json={"username": "operator", "password": "operator123"})
    assert op_login.status_code == 200
    assert op_login.json()["token_type"] == "bearer"
    op_headers = {"Authorization": f"Bearer {op_login.json()['access_token']}"}
    assert client.get("/counters", headers=op_headers).status_code == 200
    assert client.get("/heatmap", headers=op_headers).status_code == 200
    assert client.get("/display", headers=op_headers).status_code == 200
    assert client.get("/dashboard", headers=op_headers).status_code == 403

    # Admin role can access all protected routes including /heatmap
    adm_login = client.post("/auth/login", json={"username": "admin", "password": "admin123"})
    assert adm_login.status_code == 200
    assert adm_login.json()["token_type"] == "bearer"
    adm_headers = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}
    assert client.get("/auth/me", headers=adm_headers).status_code == 200
    assert client.get("/counters", headers=adm_headers).status_code == 200
    assert client.get("/dashboard", headers=adm_headers).status_code == 200
    assert client.get("/heatmap", headers=adm_headers).status_code == 200
    assert client.get("/display", headers=adm_headers).status_code == 200


def test_openapi_declares_http_bearer_scheme_on_protected_routes(client):
    spec = client.get("/openapi.json").json()
    schemes = spec.get("components", {}).get("securitySchemes", {})
    assert "HTTPBearer" in schemes
    assert schemes["HTTPBearer"]["type"] == "http"
    assert schemes["HTTPBearer"]["scheme"] == "bearer"

    # Protected routes must reference HTTPBearer and must not expose a raw authorization header param
    for path, method in (
        ("/heatmap", "get"),
        ("/dashboard", "get"),
        ("/counters", "get"),
        ("/auth/me", "get"),
        ("/display", "get"),
    ):
        op = spec["paths"][path][method]
        assert {"HTTPBearer": []} in op.get("security", [])
        header_params = [p for p in op.get("parameters", []) if p.get("name", "").lower() == "authorization"]
        assert header_params == []

    # Public routes must not require HTTPBearer
    for path, method in (
        ("/health", "get"),
        ("/services", "get"),
        ("/tokens", "post"),
        ("/auth/login", "post"),
    ):
        op = spec["paths"][path][method]
        assert "security" not in op
