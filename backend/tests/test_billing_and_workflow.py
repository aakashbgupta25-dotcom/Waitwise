from datetime import date, timedelta
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.billing import calculate_charges
from app.database import Base, get_db
from app.main import app
from app.models import Advertisement, AdvertisementEvent, utcnow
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
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _bank_ad_payload(**overrides):
    today = utcnow().date()
    payload = {
        "campaign_name": "Q1 Savings",
        "title": "Civic Smart Savings",
        "description": "Earn 7% p.a. on your Civic savings account today.",
        "image_url": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "destination_url": "https://civicbank.example/savings",
        "category": "savings",
        "start_date": (today - timedelta(days=1)).isoformat(),
        "end_date": (today + timedelta(days=30)).isoformat(),
        "status": "pending_approval",
        "target_branch": None,
        "target_service": None,
    }
    payload.update(overrides)
    return payload


def test_cpm_and_cpc_exact_calculation():
    # Example from spec: 50,000 impressions @ ₹100 CPM + 500 clicks @ ₹2 CPC = ₹6,000
    calc = calculate_charges(impressions=50_000, clicks=500, cpm_rate=100.0, cpc_rate=2.0, tax_percent=0.0)
    assert calc["impression_charges"] == 5000.0
    assert calc["click_charges"] == 1000.0
    assert calc["subtotal"] == 6000.0
    assert calc["total_amount"] == 6000.0


def test_bank_manager_workflow_isolation_and_super_admin_approval(ctx):
    client, _ = ctx
    civic_headers = _login(client, "bank_civic", "bank123")
    metro_headers = _login(client, "bank_metro", "bank123")
    admin_headers = _login(client, "admin", "admin123")

    # Civic creates an ad -> starts as pending_approval
    created = client.post("/advertisements", json=_bank_ad_payload(), headers=civic_headers)
    assert created.status_code == 201, created.text
    ad = created.json()
    assert ad["bank_id"] == 1
    assert ad["approval_status"] == "pending_approval"

    # Bank manager cannot activate an unapproved ad
    act_fail = client.post(f"/advertisements/{ad['id']}/status", json={"status": "active"}, headers=civic_headers)
    assert act_fail.status_code == 400

    # Bank manager cannot approve their own ad (Super Admin only)
    assert client.post(f"/admin/advertisements/{ad['id']}/approve", headers=civic_headers).status_code == 403

    # Bank isolation: Metro cannot view, update, or delete Civic's ad
    assert client.get(f"/advertisements/{ad['id']}", headers=metro_headers).status_code == 403
    assert client.delete(f"/advertisements/{ad['id']}", headers=metro_headers).status_code == 403
    assert client.get("/advertisements", headers=metro_headers).json() == []

    # Pending ad is NOT shown on customer /advertisements/active
    assert client.get("/advertisements/active").json() == []

    # Admin rejects with reason -> bank sees rejection reason -> resubmits -> admin approves
    rejected = client.post(
        f"/admin/advertisements/{ad['id']}/reject",
        json={"reason": "Update headline wording"},
        headers=admin_headers,
    )
    assert rejected.status_code == 200
    assert rejected.json()["approval_status"] == "rejected"
    assert rejected.json()["rejection_reason"] == "Update headline wording"

    resubmitted = client.post(f"/advertisements/{ad['id']}/submit", headers=civic_headers)
    assert resubmitted.status_code == 200
    assert resubmitted.json()["approval_status"] == "pending_approval"

    approved = client.post(f"/admin/advertisements/{ad['id']}/approve", headers=admin_headers)
    assert approved.status_code == 200
    assert approved.json()["approval_status"] == "approved"
    assert approved.json()["status"] == "active"

    # Now customer /advertisements/active shows it
    active_ads = client.get("/advertisements/active").json()
    assert len(active_ads) == 1
    assert active_ads[0]["id"] == ad["id"]

    # Bank manager can pause and re-activate an approved ad
    paused = client.post(f"/advertisements/{ad['id']}/status", json={"status": "paused"}, headers=civic_headers)
    assert paused.status_code == 200
    assert paused.json()["status"] == "paused"
    assert client.get("/advertisements/active").json() == []

    reactivated = client.post(f"/advertisements/{ad['id']}/status", json={"status": "active"}, headers=civic_headers)
    assert reactivated.status_code == 200
    assert len(client.get("/advertisements/active").json()) == 1


def test_monthly_billing_duplicate_prevention_pdf_and_payment(ctx):
    client, SessionLocal = ctx
    civic_headers = _login(client, "bank_civic", "bank123")
    metro_headers = _login(client, "bank_metro", "bank123")
    admin_headers = _login(client, "admin", "admin123")

    # Update pricing (₹100 CPM, ₹2 CPC, 18% GST)
    pricing_res = client.put(
        "/admin/billing/pricing",
        json={"cpm_rate": 100.0, "cpc_rate": 2.0, "tax_percent": 18.0},
        headers=admin_headers,
    )
    assert pricing_res.status_code == 200
    assert pricing_res.json()["tax_percent"] == 18.0

    # Bank manager cannot change pricing
    assert client.put(
        "/admin/billing/pricing",
        json={"cpm_rate": 1.0, "cpc_rate": 1.0, "tax_percent": 0.0},
        headers=civic_headers,
    ).status_code == 403

    # Create & approve an ad for Civic
    ad = client.post("/advertisements", json=_bank_ad_payload(), headers=civic_headers).json()
    client.post(f"/admin/advertisements/{ad['id']}/approve", headers=admin_headers)

    # Create a customer token & record 1 valid impression + 1 valid click
    tok = client.post("/tokens", json={"service_id": 1, "walk_in": True}).json()
    cust_headers = {"X-Customer-Token": tok["customer_access_token"]}
    assert client.post(
        f"/advertisements/{ad['id']}/impression",
        json={"token_id": tok["id"], "session_id": "sess-1"},
        headers=cust_headers,
    ).json()["recorded"] is True
    assert client.post(
        f"/advertisements/{ad['id']}/click",
        json={"token_id": tok["id"], "session_id": "sess-1"},
        headers=cust_headers,
    ).json()["recorded"] is True

    # Add 999 more impressions in DB for current month so total = 1,000 impressions (₹100) + 1 click (₹2) = ₹102 + 18% = ₹120.36
    now = utcnow()
    billing_month = now.strftime("%Y-%m")
    db = SessionLocal()
    try:
        for i in range(999):
            db.add(
                AdvertisementEvent(
                    advertisement_id=ad["id"],
                    bank_id=1,
                    event_type="impression",
                    dedupe_key=f"bulk-imp-{i}",
                    created_at=now,
                )
            )
        db.commit()
    finally:
        db.close()

    # Generate monthly invoices
    gen = client.post("/admin/billing/generate", json={"billing_month": billing_month}, headers=admin_headers)
    assert gen.status_code == 200, gen.text
    assert gen.json()["generated_count"] == 2  # Bank 1 & Bank 2

    civic_inv = next(inv for inv in gen.json()["invoices"] if inv["bank_id"] == 1)
    assert civic_inv["total_impressions"] == 1000
    assert civic_inv["total_clicks"] == 1
    assert civic_inv["impression_charges"] == 100.0
    assert civic_inv["click_charges"] == 2.0
    assert civic_inv["subtotal"] == 102.0
    assert civic_inv["tax_amount"] == 18.36
    assert civic_inv["total_amount"] == 120.36
    assert civic_inv["status"] == "unpaid"

    # Duplicate generation for same month is prevented
    gen_dup = client.post("/admin/billing/generate", json={"billing_month": billing_month}, headers=admin_headers)
    assert gen_dup.status_code == 200
    assert gen_dup.json()["generated_count"] == 0
    assert set(gen_dup.json()["skipped_bank_ids"]) == {1, 2}

    # Bank isolation on invoices & PDF download
    assert client.get(f"/billing/invoices/{civic_inv['id']}", headers=metro_headers).status_code == 403
    assert client.get(f"/billing/invoices/{civic_inv['id']}/download", headers=metro_headers).status_code == 403

    pdf_res = client.get(f"/billing/invoices/{civic_inv['id']}/download", headers=civic_headers)
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")

    # Mark invoice paid by Super Admin
    paid = client.post(
        f"/admin/billing/invoices/{civic_inv['id']}/mark-paid",
        json={"transaction_id": "UTR-987654", "notes": "NEFT verified"},
        headers=admin_headers,
    )
    assert paid.status_code == 200
    assert paid.json()["status"] == "paid"
    assert paid.json()["payment_reference"] == "UTR-987654"
    assert len(paid.json()["payments"]) == 1

    # Admin overview & bank summary reflect updated revenue & paid state
    admin_ov = client.get("/admin/billing/overview", headers=admin_headers).json()
    assert admin_ov["paid_invoices_count"] == 1
    assert admin_ov["total_revenue"] >= 120.36

    bank_sum = client.get("/billing/summary", headers=civic_headers).json()
    assert bank_sum["paid_amount"] == 120.36
    assert bank_sum["outstanding_amount"] == 0.0
