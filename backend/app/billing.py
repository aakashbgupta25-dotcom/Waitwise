from calendar import monthrange
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from io import BytesIO
import json
from typing import Dict, List, Optional, Tuple
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from .models import (
    Advertisement,
    AdvertisementEvent,
    AdvertisingInvoice,
    AdvertisingPayment,
    AdvertisingPricing,
    Bank,
    utcnow,
)
from .schemas import (
    AdminBillingOverviewOut,
    AdvertisingInvoiceOut,
    AdvertisingPaymentOut,
    AdvertisingPricingOut,
    BankBillingSummaryOut,
    BankRevenueSummary,
    InvoiceCampaignBreakdown,
    MonthlyRevenuePoint,
)

DEFAULT_CPM_RATE = 100.0
DEFAULT_CPC_RATE = 2.0
DEFAULT_TAX_PERCENT = 0.0
CENT = Decimal("0.01")


def _money(val: Decimal) -> float:
    return float(val.quantize(CENT, rounding=ROUND_HALF_UP))


def calculate_charges(
    impressions: int,
    clicks: int,
    cpm_rate: float,
    cpc_rate: float,
    tax_percent: float = 0.0,
) -> Dict[str, float]:
    imp_dec = Decimal(max(0, int(impressions)))
    clk_dec = Decimal(max(0, int(clicks)))
    cpm_dec = Decimal(str(cpm_rate))
    cpc_dec = Decimal(str(cpc_rate))
    tax_dec = Decimal(str(tax_percent))

    impression_charges = ((imp_dec / Decimal(1000)) * cpm_dec).quantize(CENT, rounding=ROUND_HALF_UP)
    click_charges = (clk_dec * cpc_dec).quantize(CENT, rounding=ROUND_HALF_UP)
    subtotal = (impression_charges + click_charges).quantize(CENT, rounding=ROUND_HALF_UP)
    tax_amount = ((subtotal * tax_dec) / Decimal(100)).quantize(CENT, rounding=ROUND_HALF_UP)
    total_amount = (subtotal + tax_amount).quantize(CENT, rounding=ROUND_HALF_UP)

    return {
        "impression_charges": float(impression_charges),
        "click_charges": float(click_charges),
        "subtotal": float(subtotal),
        "tax_amount": float(tax_amount),
        "total_amount": float(total_amount),
    }


def get_or_create_pricing(db: Session) -> AdvertisingPricing:
    row = db.query(AdvertisingPricing).order_by(AdvertisingPricing.id.asc()).first()
    if row is None:
        row = AdvertisingPricing(
            cpm_rate=DEFAULT_CPM_RATE,
            cpc_rate=DEFAULT_CPC_RATE,
            tax_percent=DEFAULT_TAX_PERCENT,
            updated_at=utcnow(),
        )
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def update_pricing(
    db: Session,
    cpm_rate: float,
    cpc_rate: float,
    tax_percent: float,
    updated_by: str,
) -> AdvertisingPricing:
    row = get_or_create_pricing(db)
    row.cpm_rate = float(cpm_rate)
    row.cpc_rate = float(cpc_rate)
    row.tax_percent = float(tax_percent)
    row.updated_by = updated_by
    row.updated_at = utcnow()
    db.commit()
    db.refresh(row)
    return row


def _month_bounds(billing_month: str) -> Tuple[datetime, datetime, date]:
    year_s, month_s = billing_month.split("-", 1)
    year, month = int(year_s), int(month_s)
    if month < 1 or month > 12:
        raise ValueError("billing_month must be in YYYY-MM format")
    last_day = monthrange(year, month)[1]
    start_dt = datetime(year, month, 1, 0, 0, 0)
    if month == 12:
        end_dt = datetime(year + 1, 1, 1, 0, 0, 0)
    else:
        end_dt = datetime(year, month + 1, 1, 0, 0, 0)
    due_date = date(year, month, last_day) + timedelta(days=15)
    return start_dt, end_dt, due_date


def invoice_to_out(inv: AdvertisingInvoice) -> AdvertisingInvoiceOut:
    try:
        raw_campaigns = json.loads(inv.campaign_breakdown_json or "[]")
    except Exception:
        raw_campaigns = []
    campaigns = [InvoiceCampaignBreakdown(**c) for c in raw_campaigns]
    payments = [AdvertisingPaymentOut.model_validate(p) for p in sorted(inv.payments, key=lambda x: x.paid_at, reverse=True)]
    return AdvertisingInvoiceOut(
        id=inv.id,
        invoice_number=inv.invoice_number,
        bank_id=inv.bank_id,
        bank_name=inv.bank.name if inv.bank else f"Bank #{inv.bank_id}",
        billing_month=inv.billing_month,
        total_impressions=inv.total_impressions,
        total_clicks=inv.total_clicks,
        cpm_rate=inv.cpm_rate,
        cpc_rate=inv.cpc_rate,
        impression_charges=inv.impression_charges,
        click_charges=inv.click_charges,
        subtotal=inv.subtotal,
        tax_percent=inv.tax_percent,
        tax_amount=inv.tax_amount,
        total_amount=inv.total_amount,
        campaigns=campaigns,
        status=inv.status,
        generated_at=inv.generated_at,
        due_date=inv.due_date,
        paid_at=inv.paid_at,
        payment_reference=inv.payment_reference,
        payments=payments,
    )


def generate_monthly_invoices(
    db: Session,
    billing_month: str,
    bank_id: Optional[int] = None,
    now: Optional[datetime] = None,
) -> Tuple[List[AdvertisingInvoice], List[int]]:
    """
    Generates monthly invoices for the given YYYY-MM period.
    Returns (created_invoices, skipped_bank_ids_already_invoiced).
    """
    now = now or utcnow()
    start_dt, end_dt, due_date = _month_bounds(billing_month)
    pricing = get_or_create_pricing(db)

    banks_query = db.query(Bank).order_by(Bank.id.asc())
    if bank_id is not None:
        banks_query = banks_query.filter(Bank.id == bank_id)
    banks = banks_query.all()
    if bank_id is not None and not banks:
        raise ValueError("Bank not found")

    created: List[AdvertisingInvoice] = []
    skipped: List[int] = []

    for bank in banks:
        existing = (
            db.query(AdvertisingInvoice)
            .filter(
                AdvertisingInvoice.bank_id == bank.id,
                AdvertisingInvoice.billing_month == billing_month,
            )
            .first()
        )
        if existing is not None:
            skipped.append(bank.id)
            continue

        ads = db.query(Advertisement).filter(Advertisement.bank_id == bank.id).all()
        ad_ids = [ad.id for ad in ads]

        counts: Dict[int, Dict[str, int]] = {}
        if ad_ids:
            rows = (
                db.query(
                    AdvertisementEvent.advertisement_id,
                    AdvertisementEvent.event_type,
                    func.count(AdvertisementEvent.id),
                )
                .filter(
                    AdvertisementEvent.advertisement_id.in_(ad_ids),
                    AdvertisementEvent.created_at >= start_dt,
                    AdvertisementEvent.created_at < end_dt,
                )
                .group_by(AdvertisementEvent.advertisement_id, AdvertisementEvent.event_type)
                .all()
            )
            for aid, etype, cnt in rows:
                b = counts.setdefault(int(aid), {"impressions": 0, "clicks": 0})
                if etype == "impression":
                    b["impressions"] = int(cnt)
                elif etype == "click":
                    b["clicks"] = int(cnt)

        total_impressions = 0
        total_clicks = 0
        breakdown: List[dict] = []
        for ad in ads:
            b = counts.get(ad.id, {"impressions": 0, "clicks": 0})
            imps = b["impressions"]
            clks = b["clicks"]
            if imps == 0 and clks == 0:
                continue
            total_impressions += imps
            total_clicks += clks
            c_calc = calculate_charges(imps, clks, pricing.cpm_rate, pricing.cpc_rate, 0.0)
            breakdown.append(
                {
                    "advertisement_id": ad.id,
                    "title": ad.title,
                    "campaign_name": ad.campaign_name,
                    "impressions": imps,
                    "clicks": clks,
                    "impression_charges": c_calc["impression_charges"],
                    "click_charges": c_calc["click_charges"],
                    "total_charges": c_calc["subtotal"],
                }
            )

        totals = calculate_charges(
            total_impressions,
            total_clicks,
            pricing.cpm_rate,
            pricing.cpc_rate,
            pricing.tax_percent,
        )
        ym_compact = billing_month.replace("-", "")
        inv_number = f"INV-{ym_compact}-{bank.code}-{bank.id:02d}"

        invoice = AdvertisingInvoice(
            invoice_number=inv_number,
            bank_id=bank.id,
            billing_month=billing_month,
            total_impressions=total_impressions,
            total_clicks=total_clicks,
            cpm_rate=pricing.cpm_rate,
            cpc_rate=pricing.cpc_rate,
            impression_charges=totals["impression_charges"],
            click_charges=totals["click_charges"],
            subtotal=totals["subtotal"],
            tax_percent=pricing.tax_percent,
            tax_amount=totals["tax_amount"],
            total_amount=totals["total_amount"],
            campaign_breakdown_json=json.dumps(breakdown),
            status="unpaid",
            generated_at=now,
            due_date=due_date,
            created_at=now,
            updated_at=now,
        )
        db.add(invoice)
        db.flush()
        created.append(invoice)

    db.commit()
    for inv in created:
        db.refresh(inv)
    return created, skipped


def mark_invoice_paid(
    db: Session,
    invoice: AdvertisingInvoice,
    transaction_id: str,
    recorded_by: str,
    paid_date: Optional[date] = None,
    notes: Optional[str] = None,
    now: Optional[datetime] = None,
) -> AdvertisingInvoice:
    now = now or utcnow()
    paid_dt = datetime(paid_date.year, paid_date.month, paid_date.day, 12, 0, 0) if paid_date else now
    invoice.status = "paid"
    invoice.paid_at = paid_dt
    invoice.payment_reference = transaction_id.strip()
    invoice.updated_at = now

    payment = AdvertisingPayment(
        invoice_id=invoice.id,
        bank_id=invoice.bank_id,
        amount=invoice.total_amount,
        payment_method="manual",
        transaction_id=transaction_id.strip(),
        status="paid",
        paid_at=paid_dt,
        recorded_by=recorded_by,
        notes=notes.strip() if notes else None,
        created_at=now,
    )
    db.add(payment)
    db.commit()
    db.refresh(invoice)
    return invoice


def build_admin_billing_overview(db: Session, now: Optional[datetime] = None) -> AdminBillingOverviewOut:
    now = now or utcnow()
    current_month = now.strftime("%Y-%m")
    pricing = get_or_create_pricing(db)

    invoices = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .order_by(AdvertisingInvoice.billing_month.desc(), AdvertisingInvoice.id.desc())
        .all()
    )
    banks = db.query(Bank).order_by(Bank.id.asc()).all()
    ads = db.query(Advertisement).all()

    total_impressions = db.query(AdvertisementEvent.id).filter(AdvertisementEvent.event_type == "impression").count()
    total_clicks = db.query(AdvertisementEvent.id).filter(AdvertisementEvent.event_type == "click").count()

    total_revenue = round(sum(i.total_amount for i in invoices if i.status != "cancelled"), 2)
    current_month_revenue = round(
        sum(i.total_amount for i in invoices if i.billing_month == current_month and i.status != "cancelled"), 2
    )
    outstanding_amount = round(
        sum(i.total_amount for i in invoices if i.status in ("unpaid", "pending", "overdue")), 2
    )
    paid_count = sum(1 for i in invoices if i.status == "paid")
    pending_count = sum(1 for i in invoices if i.status in ("unpaid", "pending", "overdue"))

    # Monthly series across existing invoices
    month_map: Dict[str, Dict[str, float]] = {}
    for inv in invoices:
        if inv.status == "cancelled":
            continue
        m = month_map.setdefault(inv.billing_month, {"revenue": 0.0, "impressions": 0, "clicks": 0})
        m["revenue"] = round(m["revenue"] + inv.total_amount, 2)
        m["impressions"] += inv.total_impressions
        m["clicks"] += inv.total_clicks

    monthly_revenue = [
        MonthlyRevenuePoint(
            billing_month=bm,
            revenue=vals["revenue"],
            impressions=int(vals["impressions"]),
            clicks=int(vals["clicks"]),
        )
        for bm, vals in sorted(month_map.items())
    ]

    # Bank-wise summary
    event_rows = (
        db.query(
            Advertisement.bank_id,
            AdvertisementEvent.event_type,
            func.count(AdvertisementEvent.id),
        )
        .join(AdvertisementEvent, AdvertisementEvent.advertisement_id == Advertisement.id)
        .group_by(Advertisement.bank_id, AdvertisementEvent.event_type)
        .all()
    )
    bank_events: Dict[int, Dict[str, int]] = {}
    for bid, etype, cnt in event_rows:
        if bid is None:
            continue
        b = bank_events.setdefault(int(bid), {"impressions": 0, "clicks": 0})
        if etype == "impression":
            b["impressions"] = int(cnt)
        elif etype == "click":
            b["clicks"] = int(cnt)

    bank_revenue: List[BankRevenueSummary] = []
    for bank in banks:
        b_invs = [i for i in invoices if i.bank_id == bank.id and i.status != "cancelled"]
        b_ev = bank_events.get(bank.id, {"impressions": 0, "clicks": 0})
        bank_revenue.append(
            BankRevenueSummary(
                bank_id=bank.id,
                bank_name=bank.name,
                active_campaigns=sum(1 for a in ads if a.bank_id == bank.id and a.status == "active"),
                total_impressions=b_ev["impressions"],
                total_clicks=b_ev["clicks"],
                total_billed=round(sum(i.total_amount for i in b_invs), 2),
                paid_amount=round(sum(i.total_amount for i in b_invs if i.status == "paid"), 2),
                outstanding_amount=round(
                    sum(i.total_amount for i in b_invs if i.status in ("unpaid", "pending", "overdue")), 2
                ),
            )
        )

    return AdminBillingOverviewOut(
        pricing=AdvertisingPricingOut.model_validate(pricing),
        total_revenue=total_revenue,
        current_month_revenue=current_month_revenue,
        outstanding_amount=outstanding_amount,
        paid_invoices_count=paid_count,
        pending_invoices_count=pending_count,
        total_impressions=total_impressions,
        total_clicks=total_clicks,
        active_campaigns_count=sum(1 for a in ads if a.status == "active"),
        pending_approvals_count=sum(1 for a in ads if a.approval_status == "pending_approval"),
        monthly_revenue=monthly_revenue,
        bank_revenue=bank_revenue,
    )


def build_bank_billing_summary(db: Session, bank_id: int, now: Optional[datetime] = None) -> BankBillingSummaryOut:
    now = now or utcnow()
    pricing = get_or_create_pricing(db)
    bank = db.query(Bank).filter(Bank.id == bank_id).first()
    bank_name = bank.name if bank else f"Bank #{bank_id}"

    ads = db.query(Advertisement).filter(Advertisement.bank_id == bank_id).all()
    ad_ids = [a.id for a in ads]

    total_impressions = 0
    total_clicks = 0
    month_impressions = 0
    month_clicks = 0
    month_start = datetime(now.year, now.month, 1, 0, 0, 0)

    if ad_ids:
        all_rows = (
            db.query(AdvertisementEvent.event_type, func.count(AdvertisementEvent.id))
            .filter(AdvertisementEvent.advertisement_id.in_(ad_ids))
            .group_by(AdvertisementEvent.event_type)
            .all()
        )
        for etype, cnt in all_rows:
            if etype == "impression":
                total_impressions = int(cnt)
            elif etype == "click":
                total_clicks = int(cnt)

        m_rows = (
            db.query(AdvertisementEvent.event_type, func.count(AdvertisementEvent.id))
            .filter(
                AdvertisementEvent.advertisement_id.in_(ad_ids),
                AdvertisementEvent.created_at >= month_start,
            )
            .group_by(AdvertisementEvent.event_type)
            .all()
        )
        for etype, cnt in m_rows:
            if etype == "impression":
                month_impressions = int(cnt)
            elif etype == "click":
                month_clicks = int(cnt)

    total_calc = calculate_charges(total_impressions, total_clicks, pricing.cpm_rate, pricing.cpc_rate, pricing.tax_percent)
    month_calc = calculate_charges(month_impressions, month_clicks, pricing.cpm_rate, pricing.cpc_rate, pricing.tax_percent)

    invoices = db.query(AdvertisingInvoice).filter(AdvertisingInvoice.bank_id == bank_id).all()
    outstanding = round(sum(i.total_amount for i in invoices if i.status in ("unpaid", "pending", "overdue")), 2)
    paid = round(sum(i.total_amount for i in invoices if i.status == "paid"), 2)

    return BankBillingSummaryOut(
        bank_id=bank_id,
        bank_name=bank_name,
        pricing=AdvertisingPricingOut.model_validate(pricing),
        active_campaigns=sum(1 for a in ads if a.status == "active"),
        total_impressions=total_impressions,
        total_clicks=total_clicks,
        ctr=round((total_clicks / total_impressions) * 100, 2) if total_impressions else 0.0,
        estimated_total_spend=total_calc["total_amount"],
        current_month_spend=month_calc["total_amount"],
        outstanding_amount=outstanding,
        paid_amount=paid,
    )


def render_invoice_pdf(invoice: AdvertisingInvoiceOut) -> bytes:
    """Renders a clean WaitWise Advertising Invoice PDF in INR."""
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4

    # Header bar
    c.setFillColor(colors.HexColor("#0F172A"))
    c.rect(0, height - 34 * mm, width, 34 * mm, stroke=0, fill=1)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(20 * mm, height - 16 * mm, "WaitWise Advertising Invoice")
    c.setFont("Helvetica", 10)
    c.drawString(20 * mm, height - 24 * mm, "Smart Queue Management & Bank Advertising Platform")

    c.setFont("Helvetica-Bold", 11)
    c.drawRightString(width - 20 * mm, height - 16 * mm, invoice.invoice_number)
    c.setFont("Helvetica", 9)
    c.drawRightString(width - 20 * mm, height - 23 * mm, f"Status: {invoice.status.upper()}")

    # Metadata
    y = height - 48 * mm
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 11)
    c.drawString(20 * mm, y, f"Billed To: {invoice.bank_name}")
    c.setFont("Helvetica", 9.5)
    c.drawString(20 * mm, y - 6 * mm, f"Billing Period: {invoice.billing_month}")
    c.drawString(20 * mm, y - 12 * mm, f"Generated: {invoice.generated_at.strftime('%Y-%m-%d')}")
    c.drawString(20 * mm, y - 18 * mm, f"Due Date: {invoice.due_date.isoformat()}")
    if invoice.paid_at:
        c.drawString(115 * mm, y - 6 * mm, f"Paid On: {invoice.paid_at.strftime('%Y-%m-%d')}")
    if invoice.payment_reference:
        c.drawString(115 * mm, y - 12 * mm, f"Payment Ref: {invoice.payment_reference}")

    # Campaign table header
    y -= 30 * mm
    c.setFillColor(colors.HexColor("#F1F5F9"))
    c.rect(20 * mm, y - 2 * mm, width - 40 * mm, 8 * mm, stroke=0, fill=1)
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 9)
    c.drawString(22 * mm, y + 0.5 * mm, "Campaign")
    c.drawRightString(115 * mm, y + 0.5 * mm, "Impressions")
    c.drawRightString(140 * mm, y + 0.5 * mm, "Clicks")
    c.drawRightString(185 * mm, y + 0.5 * mm, "Charges (INR)")

    y -= 8 * mm
    c.setFont("Helvetica", 9)
    if not invoice.campaigns:
        c.drawString(22 * mm, y, "No billable campaign activity recorded for this period.")
        y -= 7 * mm
    else:
        for camp in invoice.campaigns[:15]:
            c.drawString(22 * mm, y, (camp.campaign_name or camp.title)[:42])
            c.drawRightString(115 * mm, y, f"{camp.impressions:,}")
            c.drawRightString(140 * mm, y, f"{camp.clicks:,}")
            c.drawRightString(185 * mm, y, f"INR {camp.total_charges:,.2f}")
            y -= 7 * mm

    # Summary box
    y -= 8 * mm
    c.setStrokeColor(colors.HexColor("#CBD5E1"))
    c.line(20 * mm, y, width - 20 * mm, y)
    y -= 8 * mm

    c.setFont("Helvetica", 9.5)
    c.drawString(110 * mm, y, f"Impressions ({invoice.total_impressions:,} @ INR {invoice.cpm_rate:.2f}/1000):")
    c.drawRightString(185 * mm, y, f"INR {invoice.impression_charges:,.2f}")
    y -= 6 * mm
    c.drawString(110 * mm, y, f"Clicks ({invoice.total_clicks:,} @ INR {invoice.cpc_rate:.2f}/click):")
    c.drawRightString(185 * mm, y, f"INR {invoice.click_charges:,.2f}")
    y -= 6 * mm
    c.drawString(110 * mm, y, "Subtotal:")
    c.drawRightString(185 * mm, y, f"INR {invoice.subtotal:,.2f}")
    y -= 6 * mm
    c.drawString(110 * mm, y, f"Tax ({invoice.tax_percent:.2f}%):")
    c.drawRightString(185 * mm, y, f"INR {invoice.tax_amount:,.2f}")
    y -= 8 * mm

    c.setFont("Helvetica-Bold", 11)
    c.drawString(110 * mm, y, "Total Payable:")
    c.drawRightString(185 * mm, y, f"INR {invoice.total_amount:,.2f}")

    c.setFont("Helvetica", 8)
    c.setFillColor(colors.HexColor("#64748B"))
    c.drawString(20 * mm, 18 * mm, "Generated by WaitWise Advertising & Billing Engine. All amounts in Indian Rupees (INR).")

    c.showPage()
    c.save()
    return buf.getvalue()
