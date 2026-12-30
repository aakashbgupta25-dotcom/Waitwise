from datetime import date, timedelta
from datetime import datetime, timezone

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


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _ad_payload(**overrides):
    today = _today()
    payload = {
        "title": "Test Savings Offer",
        "description": "A helpful savings offer for customers.",
        "image_url": None,
        "destination_url": "https://example.com/savings",
        "category": "savings",
        "start_date": (today - timedelta(days=1)).isoformat(),
        "end_date": (today + timedelta(days=30)).isoformat(),
        "status": "active",
        "target_branch": None,
        "target_service": None,
    }
    payload.update(overrides)
    return payload


def _create_ad(client: TestClient, headers: dict, **overrides):
    res = client.post("/admin/advertisements", json=_ad_payload(**overrides), headers=headers)
    assert res.status_code == 201, res.text
    return res.json()


def _service_id(client: TestClient, code: str) -> int:
    services = client.get("/services").json()
    return next(s["id"] for s in services if s["code"] == code)


def _create_token(client: TestClient, service_id: int) -> dict:
    res = client.post("/tokens", json={"service_id": service_id, "walk_in": True})
    assert res.status_code == 200, res.text
    return res.json()


def test_advertisement_crud_and_admin_authorization(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    operator_headers = _auth_headers(client, "operator", "operator123")

    assert client.get("/admin/advertisements").status_code == 401
    assert client.get("/admin/advertisements", headers=operator_headers).status_code == 403
    assert client.post("/admin/advertisements", json=_ad_payload(), headers=operator_headers).status_code == 403

    created = _create_ad(client, admin_headers)
    assert created["title"] == "Test Savings Offer"
    assert created["status"] == "active"
    assert created["impressions"] == 0
    assert created["clicks"] == 0
    assert created["ctr"] == 0.0

    updated = client.patch(
        f"/admin/advertisements/{created['id']}",
        json={"title": "Updated Savings Offer", "description": "Updated description for the offer."},
        headers=admin_headers,
    )
    assert updated.status_code == 200
    assert updated.json()["title"] == "Updated Savings Offer"

    deactivated = client.post(
        f"/admin/advertisements/{created['id']}/status",
        json={"status": "inactive"},
        headers=admin_headers,
    )
    assert deactivated.status_code == 200
    assert deactivated.json()["status"] == "inactive"

    activated = client.post(
        f"/admin/advertisements/{created['id']}/status",
        json={"status": "active"},
        headers=admin_headers,
    )
    assert activated.status_code == 200
    assert activated.json()["status"] == "active"

    listed = client.get("/admin/advertisements", headers=admin_headers)
    assert listed.status_code == 200
    assert any(ad["id"] == created["id"] for ad in listed.json())

    deleted = client.delete(f"/admin/advertisements/{created['id']}", headers=admin_headers)
    assert deleted.status_code == 204
    assert client.get("/admin/advertisements", headers=admin_headers).json() == []


def test_advertisement_validation_rejects_unsafe_urls_and_bad_dates(client):
    admin_headers = _auth_headers(client, "admin", "admin123")

    bad_payloads = [
        _ad_payload(destination_url="javascript:alert(1)"),
        _ad_payload(destination_url="ftp://example.com/savings"),
        _ad_payload(destination_url="https://user:pass@example.com/savings"),
        _ad_payload(image_url="javascript:alert(1)"),
        _ad_payload(
            start_date=(_today() + timedelta(days=2)).isoformat(),
            end_date=_today().isoformat(),
        ),
        _ad_payload(title=""),
        _ad_payload(description="short"),
    ]

    for payload in bad_payloads:
        res = client.post("/admin/advertisements", json=payload, headers=admin_headers)
        assert res.status_code == 422, (payload, res.text)

    res = client.patch(
        "/admin/advertisements/999999",
        json={"title": "Missing advertisement"},
        headers=admin_headers,
    )
    assert res.status_code == 404


def test_customer_eligibility_respects_dates_and_targeting(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    today = _today()

    _create_ad(
        client,
        admin_headers,
        title="General Offer",
        target_branch=None,
        target_service=None,
    )
    _create_ad(
        client,
        admin_headers,
        title="Future Offer",
        start_date=(today + timedelta(days=1)).isoformat(),
        end_date=(today + timedelta(days=10)).isoformat(),
    )
    _create_ad(
        client,
        admin_headers,
        title="Past Offer",
        start_date=(today - timedelta(days=10)).isoformat(),
        end_date=(today - timedelta(days=1)).isoformat(),
    )
    _create_ad(
        client,
        admin_headers,
        title="Inactive Offer",
        status="inactive",
    )
    _create_ad(
        client,
        admin_headers,
        title="Deposit Targeted Offer",
        target_service="D",
    )
    _create_ad(
        client,
        admin_headers,
        title="Withdrawal Targeted Offer",
        target_service="W",
    )
    _create_ad(
        client,
        admin_headers,
        title="Other Branch Offer",
        target_branch="Other Branch",
    )

    deposit_token = _create_token(client, _service_id(client, "D"))
    withdrawal_token = _create_token(client, _service_id(client, "W"))

    deposit_ads = client.get(
        f"/advertisements/eligible?token_id={deposit_token['id']}"
    ).json()
    deposit_titles = {ad["title"] for ad in deposit_ads}
    assert "General Offer" in deposit_titles
    assert "Deposit Targeted Offer" in deposit_titles
    assert "Withdrawal Targeted Offer" not in deposit_titles
    assert "Future Offer" not in deposit_titles
    assert "Past Offer" not in deposit_titles
    assert "Inactive Offer" not in deposit_titles
    assert "Other Branch Offer" not in deposit_titles

    withdrawal_ads = client.get(
        f"/advertisements/eligible?token_id={withdrawal_token['id']}"
    ).json()
    withdrawal_titles = {ad["title"] for ad in withdrawal_ads}
    assert "General Offer" in withdrawal_titles
    assert "Withdrawal Targeted Offer" in withdrawal_titles
    assert "Deposit Targeted Offer" not in withdrawal_titles

    missing_token = client.get("/advertisements/eligible?token_id=999999")
    assert missing_token.status_code == 404


def test_impression_dedupe_click_tracking_and_ctr(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    ad = _create_ad(client, admin_headers)
    svc_id = _service_id(client, "D")
    t1 = _create_token(client, svc_id)
    t2 = _create_token(client, svc_id)
    h1 = {"X-Customer-Token": t1["customer_access_token"]}
    h2 = {"X-Customer-Token": t2["customer_access_token"]}

    # Unauthenticated & cross-customer manipulation blocked
    assert client.post(f"/advertisements/{ad['id']}/impressions", json={"token_id": t1["id"]}).status_code == 403
    assert client.post(f"/advertisements/{ad['id']}/impressions", json={"token_id": t1["id"]}, headers=h2).status_code == 403

    first = client.post(f"/advertisements/{ad['id']}/impressions", json={"token_id": t1["id"]}, headers=h1)
    assert first.status_code == 200
    assert first.json() == {"recorded": True, "duplicate": False}

    duplicate = client.post(f"/advertisements/{ad['id']}/impressions", json={"token_id": t1["id"]}, headers=h1)
    assert duplicate.status_code == 200
    assert duplicate.json() == {"recorded": False, "duplicate": True}

    second = client.post(f"/advertisements/{ad['id']}/impressions", json={"token_id": t2["id"]}, headers=h2)
    assert second.status_code == 200
    assert second.json()["recorded"] is True

    click = client.post(f"/advertisements/{ad['id']}/clicks", json={"token_id": t1["id"]}, headers=h1)
    assert click.status_code == 200
    assert click.json()["recorded"] is True

    duplicate_click = client.post(f"/advertisements/{ad['id']}/clicks", json={"token_id": t1["id"]}, headers=h1)
    assert duplicate_click.json()["duplicate"] is True

    analytics = client.get("/admin/advertisements/analytics", headers=admin_headers).json()
    campaign = next(c for c in analytics["campaigns"] if c["id"] == ad["id"])
    assert campaign["impressions"] == 2
    assert campaign["clicks"] == 1
    assert campaign["ctr"] == 50.0
    assert analytics["overview"]["total_impressions"] == 2
    assert analytics["overview"]["total_clicks"] == 1
    assert analytics["overview"]["overall_ctr"] == 50.0


def test_impressions_rejected_when_ad_inactive_or_outside_schedule(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    today = _today()
    tok = _create_token(client, _service_id(client, "D"))
    cust_headers = {"X-Customer-Token": tok["customer_access_token"]}

    inactive = _create_ad(
        client,
        admin_headers,
        title="Inactive Offer",
        status="inactive",
    )
    outside_schedule = _create_ad(
        client,
        admin_headers,
        title="Outside Schedule Offer",
        start_date=(today + timedelta(days=1)).isoformat(),
        end_date=(today + timedelta(days=5)).isoformat(),
    )

    for ad in (inactive, outside_schedule):
        res = client.post(f"/advertisements/{ad['id']}/impressions", json={"token_id": tok["id"]}, headers=cust_headers)
        assert res.status_code == 409

    invalid_token = client.post(f"/advertisements/{inactive['id']}/impressions", json={"token_id": 0}, headers=cust_headers)
    assert invalid_token.status_code == 422


def test_advertisement_update_validation_and_clearing(client):
    admin_headers = _auth_headers(client, "admin", "admin123")
    ad = _create_ad(client, admin_headers)

    invalid_date = client.patch(
        f"/admin/advertisements/{ad['id']}",
        json={"start_date": (_today() + timedelta(days=5)).isoformat(), "end_date": (_today() + timedelta(days=1)).isoformat()},
        headers=admin_headers,
    )
    assert invalid_date.status_code == 400

    bad_service = client.patch(
        f"/admin/advertisements/{ad['id']}",
        json={"target_service": "ZZZ"},
        headers=admin_headers,
    )
    assert bad_service.status_code == 400

    bad_url = client.patch(
        f"/admin/advertisements/{ad['id']}",
        json={"image_url": "javascript:alert(1)"},
        headers=admin_headers,
    )
    assert bad_url.status_code == 422

    null_title = client.patch(
        f"/admin/advertisements/{ad['id']}",
        json={"title": None},
        headers=admin_headers,
    )
    assert null_title.status_code == 422

    empty_service = client.patch(
        f"/admin/advertisements/{ad['id']}",
        json={"target_service": ""},
        headers=admin_headers,
    )
    assert empty_service.status_code == 200
    assert empty_service.json()["target_service"] is None

    cleared = client.patch(
        f"/admin/advertisements/{ad['id']}",
        json={"image_url": None, "target_service": None, "target_branch": None},
        headers=admin_headers,
    )
    assert cleared.status_code == 200
    assert cleared.json()["image_url"] is None
    assert cleared.json()["target_service"] is None
    assert cleared.json()["target_branch"] is None


def test_demo_reset_seeds_ads_idempotently(client):
    admin_headers = _auth_headers(client, "admin", "admin123")

    assert client.post("/demo/reset", headers=admin_headers).status_code == 200
    first = client.get("/admin/advertisements", headers=admin_headers).json()
    assert len(first) == 2

    assert client.post("/demo/reset", headers=admin_headers).status_code == 200
    second = client.get("/admin/advertisements", headers=admin_headers).json()
    assert len(second) == 2
    assert {ad["title"] for ad in first} == {ad["title"] for ad in second}


def test_ad_analytics_requires_admin_and_reports_empty_state(client):
    operator_headers = _auth_headers(client, "operator", "operator123")

    assert client.get("/admin/advertisements/analytics").status_code == 401
    assert client.get("/admin/advertisements/analytics", headers=operator_headers).status_code == 403

    analytics = client.get("/admin/advertisements/analytics", headers=operator_headers).status_code
    assert analytics == 403

    admin_headers = _auth_headers(client, "admin", "admin123")
    empty = client.get("/admin/advertisements/analytics", headers=admin_headers).json()
    assert empty["overview"]["total_advertisements"] == 0
    assert empty["overview"]["total_impressions"] == 0
    assert empty["overview"]["overall_ctr"] == 0.0
    assert empty["campaigns"] == []