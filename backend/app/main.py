import asyncio
from contextlib import asynccontextmanager
from datetime import timedelta
import socket
from typing import List, Optional
from fastapi import Depends, FastAPI, Header, HTTPException, Response, Security
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func, inspect, or_, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from .auth import (
    ROLE_PERMISSIONS,
    AuthUser,
    authenticate_user,
    bearer_scheme,
    create_access_token,
    create_customer_access_token,
    get_current_user,
    require_role,
    verify_access_token,
    verify_customer_access_token,
)
from .billing import (
    build_admin_billing_overview,
    build_bank_billing_summary,
    calculate_charges,
    generate_monthly_invoices,
    get_or_create_pricing,
    invoice_to_out,
    mark_invoice_paid,
    render_invoice_pdf,
    update_pricing,
)
from .database import Base, SessionLocal, engine, get_db
from .forecast import compute_forecast
from .heatmap import build_heatmap
from .models import (
    Advertisement,
    AdvertisementEvent,
    AdvertisingInvoice,
    AdvertisingPayment,
    AdvertisingPricing,
    Bank,
    Counter,
    CounterService,
    Event,
    Notification,
    PushSubscription,
    Service,
    Token,
    utcnow,
)
from .no_show import (
    MAX_GRACE_SECONDS,
    MIN_GRACE_SECONDS,
    compute_remaining_seconds,
    get_grace_period_seconds,
    process_expired_no_shows,
    set_grace_period_seconds,
)
from .notifications import (
    VAPID_PUBLIC_KEY,
    build_notification_analytics,
    evaluate_queue_notifications,
    is_vapid_configured,
    notify_counter_changed,
    notify_no_show_expired,
    notify_service_completed,
    notify_service_started,
    notify_token_created,
)
from .prediction import build_prediction_overview, predict_token_wait
from .queue_logic import (
    calculate_counter_wait,
    call_next_for_counter,
    compute_token_position_and_wait,
    generate_token_number,
    get_counter_active_token,
    get_crowd_level_from_waiting,
    get_eligible_counters,
    handle_counter_status_change,
    is_over_30_min,
    order_counter_waiting_queue,
    queue_lock,
    recommend_counter,
)
from .schemas import (
    AdAnalyticsOut,
    AdEngagementRequest,
    AdOverviewOut,
    AdRejectRequest,
    AdStatusUpdate,
    AdminBillingOverviewOut,
    AdvertisementCreate,
    AdvertisementCustomerOut,
    AdvertisementOut,
    AdvertisementUpdate,
    AdvertisingInvoiceOut,
    AdvertisingPricingOut,
    AdvertisingPricingUpdate,
    AlertOut,
    AuthUserOut,
    BankBillingSummaryOut,
    CounterCreate,
    CounterDetailOut,
    CounterPatch,
    CounterServiceBrief,
    DashboardOut,
    DisplayOut,
    EligibleCounterOption,
    ForecastOut,
    HeatmapOut,
    InvoiceGenerateRequest,
    InvoiceMarkPaidRequest,
    LoginRequest,
    LoginResponse,
    NoShowSettingsOut,
    NoShowSettingsPatch,
    NotificationAnalyticsOut,
    NotificationListOut,
    NotificationOut,
    PredictionOut,
    PredictionOverviewOut,
    PushSubscriptionCreate,
    PushSubscriptionDelete,
    ReassignRequest,
    ServiceCreate,
    ServiceOut,
    ServiceUpdate,
    SimulationOut,
    SimulationRequest,
    TimeSeriesPoint,
    TokenBrief,
    TokenCreate,
    TokenEventOut,
    TokenOut,
)
from .seed import seed_database
from .simulation import run_simulation

BRANCH_NAME = "Civic Central Branch"


def _ensure_schema_columns():
    inspector = inspect(engine)
    if "tokens" in inspector.get_table_names():
        cols = {c["name"] for c in inspector.get_columns("tokens")}
        with engine.begin() as conn:
            if "predicted_wait_minutes" not in cols:
                conn.execute(text("ALTER TABLE tokens ADD COLUMN predicted_wait_minutes FLOAT"))
            if "no_show_deadline" not in cols:
                conn.execute(text("ALTER TABLE tokens ADD COLUMN no_show_deadline DATETIME"))
            if "no_show_at" not in cols:
                conn.execute(text("ALTER TABLE tokens ADD COLUMN no_show_at DATETIME"))
            if "no_show_reason" not in cols:
                conn.execute(text("ALTER TABLE tokens ADD COLUMN no_show_reason VARCHAR(160)"))
            if "last_notified_wait_minutes" not in cols:
                conn.execute(text("ALTER TABLE tokens ADD COLUMN last_notified_wait_minutes FLOAT"))
    if "advertisements" in inspector.get_table_names():
        ad_cols = {c["name"] for c in inspector.get_columns("advertisements")}
        with engine.begin() as conn:
            if "bank_id" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN bank_id INTEGER"))
            if "campaign_name" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN campaign_name VARCHAR(120)"))
            if "approval_status" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN approval_status VARCHAR(30) NOT NULL DEFAULT 'approved'"))
            if "rejection_reason" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN rejection_reason TEXT"))
            if "approved_by" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN approved_by VARCHAR(80)"))
            if "approved_at" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN approved_at DATETIME"))
            if "created_by" not in ad_cols:
                conn.execute(text("ALTER TABLE advertisements ADD COLUMN created_by VARCHAR(80)"))
    if "advertisement_events" in inspector.get_table_names():
        ev_cols = {c["name"] for c in inspector.get_columns("advertisement_events")}
        with engine.begin() as conn:
            if "bank_id" not in ev_cols:
                conn.execute(text("ALTER TABLE advertisement_events ADD COLUMN bank_id INTEGER"))
            if "token_id" not in ev_cols:
                conn.execute(text("ALTER TABLE advertisement_events ADD COLUMN token_id INTEGER"))
            if "session_id" not in ev_cols:
                conn.execute(text("ALTER TABLE advertisement_events ADD COLUMN session_id VARCHAR(120)"))


async def _no_show_expiry_loop():
    while True:
        try:
            await asyncio.sleep(5)
            db = SessionLocal()
            try:
                process_expired_no_shows(db)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception:
            continue


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    _ensure_schema_columns()
    db = SessionLocal()
    try:
        seed_database(db, with_demo_activity=True)
        process_expired_no_shows(db)
    finally:
        db.close()
    expiry_task = asyncio.create_task(_no_show_expiry_loop())
    try:
        yield
    finally:
        expiry_task.cancel()
        try:
            await expiry_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="WaitWise API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _token_to_brief(token: Token, now=None) -> TokenBrief:
    now = now or utcnow()
    wait_so_far = max(0.0, round((now - token.created_at).total_seconds() / 60.0, 1))
    return TokenBrief(
        id=token.id,
        number=token.number,
        service_id=token.service_id,
        service_name=token.service.name if token.service else "",
        service_code=token.service.code if token.service else "",
        counter_id=token.counter_id,
        counter_name=token.counter.name if token.counter else None,
        priority=bool(token.priority),
        priority_reason=token.priority_reason,
        status=token.status,
        wait_so_far_minutes=wait_so_far,
        over_30_min=is_over_30_min(token, now=now),
        created_at=token.created_at,
        called_at=token.called_at,
        started_at=token.started_at,
        no_show_deadline=token.no_show_deadline,
        no_show_at=token.no_show_at,
        no_show_reason=token.no_show_reason,
        remaining_seconds=compute_remaining_seconds(token, now=now),
    )


def _build_token_out(
    db: Session,
    token: Token,
    reused: bool = False,
    now=None,
    include_customer_token: bool = False,
) -> TokenOut:
    now = now or utcnow()
    # Ensure relationships are loaded
    token = (
        db.query(Token)
        .options(joinedload(Token.service), joinedload(Token.counter), joinedload(Token.events))
        .filter(Token.id == token.id)
        .first()
    )
    pos, ahead, wait_mins = compute_token_position_and_wait(db, token, now=now)

    eligible_counters_list: List[EligibleCounterOption] = []
    for ctr in get_eligible_counters(db, token.service_id, only_open=True):
        c_wait, c_len, _ = calculate_counter_wait(db, ctr, now=now)
        eligible_counters_list.append(
            EligibleCounterOption(
                counter_id=ctr.id,
                counter_name=ctr.name,
                estimated_wait_minutes=round(c_wait, 1),
                queue_length=c_len,
                services_count=len(ctr.service_links),
            )
        )

    events_sorted = sorted(token.events, key=lambda e: (e.created_at, e.id), reverse=True)
    return TokenOut(
        id=token.id,
        number=token.number,
        service_id=token.service_id,
        service_name=token.service.name if token.service else "",
        service_code=token.service.code if token.service else "",
        counter_id=token.counter_id,
        counter_name=token.counter.name if token.counter else None,
        priority=bool(token.priority),
        priority_reason=token.priority_reason,
        status=token.status,
        position=pos,
        ahead_count=ahead,
        estimated_wait_minutes=wait_mins,
        recommendation_reason=token.recommendation_reason,
        over_30_min=is_over_30_min(token, now=now),
        near_turn=(token.status == "waiting" and ahead <= 1),
        eligible_counters=eligible_counters_list,
        existing_token_reused=reused,
        created_at=token.created_at,
        called_at=token.called_at,
        started_at=token.started_at,
        completed_at=token.completed_at,
        no_show_deadline=token.no_show_deadline,
        no_show_at=token.no_show_at,
        no_show_reason=token.no_show_reason,
        remaining_seconds=compute_remaining_seconds(token, now=now),
        customer_access_token=create_customer_access_token(token.id) if include_customer_token else None,
        events=[TokenEventOut.model_validate(e) for e in events_sorted],
    )


def _build_counter_detail(db: Session, counter: Counter, now=None) -> CounterDetailOut:
    now = now or utcnow()
    active = get_counter_active_token(db, counter.id)
    waiting = (
        db.query(Token)
        .options(joinedload(Token.service), joinedload(Token.counter))
        .filter(Token.counter_id == counter.id, Token.status == "waiting")
        .all()
    )
    ordered_waiting = order_counter_waiting_queue(counter, waiting, now=now)
    est_wait, q_len, _ = calculate_counter_wait(db, counter, now=now)

    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    served_today = (
        db.query(Token)
        .filter(
            Token.counter_id == counter.id,
            Token.status == "completed",
            Token.completed_at >= start_of_day,
        )
        .count()
    )

    services_brief = [
        CounterServiceBrief(
            id=cs.service.id,
            code=cs.service.code,
            name=cs.service.name,
            default_minutes=cs.service.default_minutes,
        )
        for cs in sorted(counter.service_links, key=lambda x: x.service_id)
        if cs.service
    ]

    return CounterDetailOut(
        id=counter.id,
        name=counter.name,
        status=counter.status,
        speed_factor=round(float(counter.speed_factor), 2),
        services=services_brief,
        current_token=_token_to_brief(active, now=now) if active else None,
        waiting_tokens=[_token_to_brief(t, now=now) for t in ordered_waiting],
        queue_length=q_len,
        estimated_wait_minutes=round(est_wait, 1),
        served_today=served_today,
    )


def _ad_stats(db: Session, ads: List[Advertisement]) -> List[AdvertisementOut]:
    if not ads:
        return []
    ids = [ad.id for ad in ads]
    pricing = get_or_create_pricing(db)
    banks = {b.id: b.name for b in db.query(Bank).all()}
    rows = (
        db.query(AdvertisementEvent.advertisement_id, AdvertisementEvent.event_type, func.count())
        .filter(AdvertisementEvent.advertisement_id.in_(ids))
        .group_by(AdvertisementEvent.advertisement_id, AdvertisementEvent.event_type)
        .all()
    )
    counts: dict[int, dict[str, int]] = {}
    for ad_id, event_type, count in rows:
        bucket = counts.setdefault(int(ad_id), {"impressions": 0, "clicks": 0})
        if event_type == "impression":
            bucket["impressions"] = int(count)
        elif event_type == "click":
            bucket["clicks"] = int(count)

    result: List[AdvertisementOut] = []
    for ad in ads:
        bucket = counts.get(ad.id, {"impressions": 0, "clicks": 0})
        impressions = bucket["impressions"]
        clicks = bucket["clicks"]
        charges = calculate_charges(impressions, clicks, pricing.cpm_rate, pricing.cpc_rate, 0.0)
        result.append(
            AdvertisementOut(
                id=ad.id,
                bank_id=ad.bank_id,
                bank_name=banks.get(ad.bank_id) if ad.bank_id else None,
                campaign_name=ad.campaign_name,
                title=ad.title,
                description=ad.description,
                image_url=ad.image_url,
                destination_url=ad.destination_url,
                category=ad.category,
                start_date=ad.start_date,
                end_date=ad.end_date,
                status=ad.status,
                approval_status=ad.approval_status or "approved",
                rejection_reason=ad.rejection_reason,
                approved_by=ad.approved_by,
                approved_at=ad.approved_at,
                created_by=ad.created_by,
                target_branch=ad.target_branch,
                target_service=ad.target_service,
                impressions=impressions,
                clicks=clicks,
                ctr=round((clicks / impressions) * 100, 2) if impressions else 0.0,
                estimated_spend=charges["subtotal"],
                created_at=ad.created_at,
                updated_at=ad.updated_at,
            )
        )
    return result


def _eligible_ad_query(db: Session, service_code: Optional[str]):
    today = utcnow().date()
    query = db.query(Advertisement).options(joinedload(Advertisement.bank)).filter(
        Advertisement.status == "active",
        Advertisement.approval_status == "approved",
        Advertisement.start_date <= today,
        Advertisement.end_date >= today,
        or_(
            Advertisement.target_branch.is_(None),
            Advertisement.target_branch == BRANCH_NAME,
        ),
    )
    if service_code:
        query = query.filter(
            or_(
                Advertisement.target_service.is_(None),
                Advertisement.target_service == service_code,
            )
        )
    else:
        query = query.filter(Advertisement.target_service.is_(None))
    return query.order_by(Advertisement.created_at.desc(), Advertisement.id.desc())


def _get_active_ad(db: Session, ad_id: int) -> Advertisement:
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    today = utcnow().date()
    if (
        ad.status != "active"
        or ad.approval_status != "approved"
        or ad.start_date > today
        or ad.end_date < today
    ):
        raise HTTPException(status_code=409, detail="Advertisement is not active")
    return ad


def _record_ad_event(
    db: Session,
    ad: Advertisement,
    event_type: str,
    dedupe_key: str,
    token_id: Optional[int] = None,
    session_id: Optional[str] = None,
) -> bool:
    key = dedupe_key.strip()
    if not key:
        raise HTTPException(status_code=422, detail="dedupe_key is required")
    existing = (
        db.query(AdvertisementEvent)
        .filter(
            AdvertisementEvent.advertisement_id == ad.id,
            AdvertisementEvent.event_type == event_type,
            AdvertisementEvent.dedupe_key == key,
        )
        .first()
    )
    if existing is not None:
        return False
    db.add(
        AdvertisementEvent(
            advertisement_id=ad.id,
            bank_id=ad.bank_id,
            token_id=token_id,
            session_id=session_id,
            event_type=event_type,
            dedupe_key=key,
            created_at=utcnow(),
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return False
    return True


def _ad_customer_out(ad: Advertisement) -> AdvertisementCustomerOut:
    return AdvertisementCustomerOut(
        id=ad.id,
        bank_id=ad.bank_id,
        bank_name=ad.bank.name if ad.bank else None,
        campaign_name=ad.campaign_name,
        title=ad.title,
        description=ad.description,
        image_url=ad.image_url,
        destination_url=ad.destination_url,
        category=ad.category,
        target_branch=ad.target_branch,
        target_service=ad.target_service,
    )


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/advertisements/eligible", response_model=List[AdvertisementCustomerOut])
@app.get("/advertisements/active", response_model=List[AdvertisementCustomerOut])
def list_eligible_advertisements(
    token_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    service_code = None
    if token_id is not None:
        token = (
            db.query(Token)
            .options(joinedload(Token.service))
            .filter(Token.id == token_id)
            .first()
        )
        if token is None:
            raise HTTPException(status_code=404, detail="Token not found")
        if token.service is not None:
            service_code = token.service.code
    ads = _eligible_ad_query(db, service_code).all()
    if token_id is not None and len(ads) > 1:
        offset = token_id % len(ads)
        ads = ads[offset:] + ads[:offset]
    return [_ad_customer_out(ad) for ad in ads]


@app.get("/network-info")
def network_info():
    lan_ip = None
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        lan_ip = s.getsockname()[0]
        s.close()
    except Exception:
        pass
    if not lan_ip or lan_ip.startswith("127."):
        try:
            lan_ip = socket.gethostbyname(socket.gethostname())
        except Exception:
            lan_ip = None
    if lan_ip and lan_ip.startswith("127."):
        lan_ip = None
    return {"lan_ip": lan_ip}


@app.post("/auth/login", response_model=LoginResponse)
def login(req: LoginRequest):
    user = authenticate_user(req.username, req.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    token = create_access_token(user)
    allowed = sorted(ROLE_PERMISSIONS.get(user.role, set()))
    return LoginResponse(
        access_token=token,
        user=AuthUserOut(
            username=user.username,
            role=user.role,  # type: ignore[arg-type]
            display_name=user.display_name,
            allowed_roles=allowed,
            bank_id=user.bank_id,
            bank_name=user.bank_name,
        ),
    )


@app.get("/auth/me", response_model=AuthUserOut)
def auth_me(user: AuthUser = Depends(get_current_user)):
    allowed = sorted(ROLE_PERMISSIONS.get(user.role, set()))
    return AuthUserOut(
        username=user.username,
        role=user.role,  # type: ignore[arg-type]
        display_name=user.display_name,
        allowed_roles=allowed,
        bank_id=user.bank_id,
        bank_name=user.bank_name,
    )


@app.get("/services", response_model=List[ServiceOut])
def list_services(db: Session = Depends(get_db)):
    process_expired_no_shows(db)
    now = utcnow()
    services = db.query(Service).order_by(Service.id.asc()).all()
    result: List[ServiceOut] = []
    for svc in services:
        rec = recommend_counter(db, svc.id, now=now)
        waiting_count = (
            db.query(Token)
            .filter(Token.service_id == svc.id, Token.status == "waiting")
            .count()
        )
        result.append(
            ServiceOut(
                id=svc.id,
                code=svc.code,
                name=svc.name,
                default_minutes=svc.default_minutes,
                estimated_wait_minutes=round(rec.estimated_wait) if rec else None,
                available=rec is not None,
                waiting_count=waiting_count,
                recommended_counter_name=rec.counter.name if rec else None,
            )
        )
    return result


@app.post("/services", response_model=ServiceOut)
def create_service(
    req: ServiceCreate,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    code = req.code.strip().upper()
    if db.query(Service).filter(Service.code == code).first():
        raise HTTPException(status_code=400, detail=f"Service code {code} already exists")
    svc = Service(code=code, name=req.name.strip(), default_minutes=req.default_minutes)
    db.add(svc)
    db.commit()
    db.refresh(svc)
    rec = recommend_counter(db, svc.id)
    return ServiceOut(
        id=svc.id,
        code=svc.code,
        name=svc.name,
        default_minutes=svc.default_minutes,
        estimated_wait_minutes=round(rec.estimated_wait) if rec else None,
        available=rec is not None,
        waiting_count=0,
        recommended_counter_name=rec.counter.name if rec else None,
    )


@app.patch("/services/{service_id}", response_model=ServiceOut)
def update_service(
    service_id: int,
    req: ServiceUpdate,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    svc = db.query(Service).filter(Service.id == service_id).first()
    if not svc:
        raise HTTPException(status_code=404, detail="Service not found")
    if req.code is not None:
        code = req.code.strip().upper()
        conflict = db.query(Service).filter(Service.code == code, Service.id != service_id).first()
        if conflict:
            raise HTTPException(status_code=400, detail=f"Service code {code} already exists")
        svc.code = code
    if req.name is not None:
        svc.name = req.name.strip()
    if req.default_minutes is not None:
        svc.default_minutes = req.default_minutes
    db.commit()
    db.refresh(svc)
    rec = recommend_counter(db, svc.id)
    waiting_count = db.query(Token).filter(Token.service_id == svc.id, Token.status == "waiting").count()
    return ServiceOut(
        id=svc.id,
        code=svc.code,
        name=svc.name,
        default_minutes=svc.default_minutes,
        estimated_wait_minutes=round(rec.estimated_wait) if rec else None,
        available=rec is not None,
        waiting_count=waiting_count,
        recommended_counter_name=rec.counter.name if rec else None,
    )


@app.post("/tokens", response_model=TokenOut)
def create_token(req: TokenCreate, db: Session = Depends(get_db)):
    with queue_lock:
        now = utcnow()
        svc = db.query(Service).filter(Service.id == req.service_id).first()
        if not svc:
            raise HTTPException(status_code=404, detail="Service not found")

        # Duplicate check for same device + service (unless walk_in from help desk)
        if req.device_id and not req.walk_in:
            existing = (
                db.query(Token)
                .filter(
                    Token.device_id == req.device_id,
                    Token.service_id == req.service_id,
                    Token.status.in_(["waiting", "called", "serving"]),
                )
                .order_by(Token.created_at.desc())
                .first()
            )
            if existing:
                return _build_token_out(db, existing, reused=True, now=now, include_customer_token=True)

        rec = recommend_counter(db, req.service_id, now=now)
        if not rec:
            raise HTTPException(
                status_code=409,
                detail="This service is unavailable right now. Please ask at the help desk.",
            )

        number = generate_token_number(db, svc)
        token = Token(
            number=number,
            service_id=svc.id,
            counter_id=rec.counter.id,
            priority=bool(req.priority),
            priority_reason=req.priority_reason if req.priority else None,
            status="waiting",
            recommendation_reason=rec.reason,
            device_id=req.device_id if not req.walk_in else None,
            created_at=now,
        )
        db.add(token)
        db.flush()

        # Store initial prediction snapshot once at creation (not on polling)
        initial_pred = predict_token_wait(db, token, now=now)
        if initial_pred.estimated_wait_minutes is not None:
            token.predicted_wait_minutes = float(initial_pred.estimated_wait_minutes)

        origin = "Help desk walk-in" if req.walk_in else "Customer joined queue"
        prio_text = f" (Priority: {req.priority_reason or 'eligible'})" if req.priority else ""
        db.add(
            Event(
                token_id=token.id,
                type="created",
                reason=f"{origin}{prio_text} -> assigned to {rec.counter.name}: {rec.reason}",
                created_at=now,
            )
        )
        db.commit()
        db.refresh(token)
        try:
            notify_token_created(db, token, svc, now=now)
            evaluate_queue_notifications(db, counter_id=token.counter_id, service_id=token.service_id, now=now)
            db.commit()
        except Exception:
            pass
        return _build_token_out(db, token, reused=False, now=now, include_customer_token=True)


@app.get("/tokens/{token_id}", response_model=TokenOut)
def get_token(token_id: int, db: Session = Depends(get_db)):
    process_expired_no_shows(db)
    token = db.query(Token).filter(Token.id == token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="Token not found")
    return _build_token_out(db, token)


@app.post("/tokens/{token_id}/cancel", response_model=TokenOut)
def cancel_token(token_id: int, db: Session = Depends(get_db)):
    with queue_lock:
        now = utcnow()
        token = db.query(Token).filter(Token.id == token_id).first()
        if not token:
            raise HTTPException(status_code=404, detail="Token not found")
        if token.status in ("completed", "cancelled", "no_show"):
            raise HTTPException(status_code=400, detail=f"Cannot cancel a {token.status} token")
        token.status = "cancelled"
        token.completed_at = now
        db.add(Event(token_id=token.id, type="cancelled", reason="Cancelled by customer", created_at=now))
        db.commit()
        try:
            evaluate_queue_notifications(db, counter_id=token.counter_id, service_id=token.service_id, now=now)
            db.commit()
        except Exception:
            pass
        return _build_token_out(db, token, now=now)


@app.post("/tokens/{token_id}/reassign", response_model=TokenOut)
def reassign_token(token_id: int, req: ReassignRequest, db: Session = Depends(get_db)):
    with queue_lock:
        now = utcnow()
        token = db.query(Token).options(joinedload(Token.counter)).filter(Token.id == token_id).first()
        if not token:
            raise HTTPException(status_code=404, detail="Token not found")
        if token.status != "waiting":
            raise HTTPException(status_code=400, detail="Only waiting tokens can be reassigned")

        target = (
            db.query(Counter)
            .options(joinedload(Counter.service_links))
            .filter(Counter.id == req.counter_id)
            .first()
        )
        if not target:
            raise HTTPException(status_code=404, detail="Target counter not found")
        if target.status != "open":
            raise HTTPException(status_code=400, detail=f"Counter {target.name} is {target.status}")
        supported_ids = {cs.service_id for cs in target.service_links}
        if token.service_id not in supported_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Counter {target.name} does not support this service",
            )

        old_counter_id = token.counter_id
        old_name = token.counter.name if token.counter else "Unassigned"
        token.counter_id = target.id
        token.recommendation_reason = f"Reassigned to {target.name}: {req.reason.strip()}"
        db.add(
            Event(
                token_id=token.id,
                type="override",
                reason=f"Moved from {old_name} to {target.name}: {req.reason.strip()}",
                created_at=now,
            )
        )
        db.commit()
        try:
            notify_counter_changed(db, token, old_counter_id, target.id, target.name, now=now)
            if old_counter_id is not None:
                evaluate_queue_notifications(db, counter_id=old_counter_id, now=now)
            evaluate_queue_notifications(db, counter_id=target.id, now=now)
            db.commit()
        except Exception:
            pass
        return _build_token_out(db, token, now=now)


@app.get("/counters", response_model=List[CounterDetailOut])
def list_counters(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("operator", "admin")),
):
    process_expired_no_shows(db)
    now = utcnow()
    counters = (
        db.query(Counter)
        .options(joinedload(Counter.service_links).joinedload(CounterService.service))
        .order_by(Counter.id.asc())
        .all()
    )
    return [_build_counter_detail(db, c, now=now) for c in counters]


@app.post("/counters", response_model=CounterDetailOut)
def create_counter(
    req: CounterCreate,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    name = req.name.strip()
    if db.query(Counter).filter(Counter.name == name).first():
        raise HTTPException(status_code=400, detail=f"Counter {name} already exists")
    ctr = Counter(name=name, status=req.status, speed_factor=req.speed_factor, last_called_priority=False)
    db.add(ctr)
    db.flush()
    for sid in set(req.service_ids):
        if db.query(Service).filter(Service.id == sid).first():
            db.add(CounterService(counter_id=ctr.id, service_id=sid))
    db.commit()
    ctr = (
        db.query(Counter)
        .options(joinedload(Counter.service_links).joinedload(CounterService.service))
        .filter(Counter.id == ctr.id)
        .first()
    )
    if ctr.status == "open":
        handle_counter_status_change(db, ctr, "closed", "open")
        db.commit()
    return _build_counter_detail(db, ctr)


@app.patch("/counters/{counter_id}", response_model=CounterDetailOut)
def patch_counter(
    counter_id: int,
    req: CounterPatch,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("operator", "admin")),
):
    with queue_lock:
        now = utcnow()
        ctr = (
            db.query(Counter)
            .options(joinedload(Counter.service_links).joinedload(CounterService.service))
            .filter(Counter.id == counter_id)
            .first()
        )
        if not ctr:
            raise HTTPException(status_code=404, detail="Counter not found")

        if req.name is not None:
            new_name = req.name.strip()
            conflict = db.query(Counter).filter(Counter.name == new_name, Counter.id != counter_id).first()
            if conflict:
                raise HTTPException(status_code=400, detail=f"Counter {new_name} already exists")
            ctr.name = new_name

        if req.speed_factor is not None:
            ctr.speed_factor = req.speed_factor

        if req.service_ids is not None:
            new_sids = set(req.service_ids)
            db.query(CounterService).filter(CounterService.counter_id == ctr.id).delete()
            db.flush()
            for sid in new_sids:
                if db.query(Service).filter(Service.id == sid).first():
                    db.add(CounterService(counter_id=ctr.id, service_id=sid))
            db.flush()
            # Reassign any waiting tokens whose service was removed from this counter
            orphaned = (
                db.query(Token)
                .filter(Token.counter_id == ctr.id, Token.status == "waiting")
                .order_by(Token.created_at.asc(), Token.id.asc())
                .all()
            )
            for tok in orphaned:
                if tok.service_id not in new_sids:
                    rec = recommend_counter(db, tok.service_id, exclude_counter_id=ctr.id, now=now)
                    if rec:
                        tok.counter_id = rec.counter.id
                        tok.recommendation_reason = f"Moved from {ctr.name} (services updated): {rec.reason}"
                        db.add(
                            Event(
                                token_id=tok.id,
                                type="reassigned",
                                reason=f"{ctr.name} service config changed -> moved to {rec.counter.name}",
                                created_at=now,
                            )
                        )
                    else:
                        tok.counter_id = None
                        tok.recommendation_reason = "Waiting for an eligible counter to open"
            db.refresh(ctr)

        old_status = ctr.status
        if req.status is not None and req.status != old_status:
            ctr.status = req.status
            db.flush()
            handle_counter_status_change(db, ctr, old_status, req.status, now=now)

        db.commit()
        try:
            evaluate_queue_notifications(db, counter_id=ctr.id, now=now)
            db.commit()
        except Exception:
            pass
        ctr = (
            db.query(Counter)
            .options(joinedload(Counter.service_links).joinedload(CounterService.service))
            .filter(Counter.id == counter_id)
            .first()
        )
        return _build_counter_detail(db, ctr, now=now)


@app.post("/counters/{counter_id}/next")
def call_next_token(
    counter_id: int,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("operator", "admin")),
):
    process_expired_no_shows(db)
    try:
        token = call_next_for_counter(db, counter_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if not token:
        return {"token": None, "message": "No one is waiting"}
    return {"token": _build_token_out(db, token), "message": f"Calling {token.number}"}


@app.post("/tokens/{token_id}/{action}", response_model=TokenOut)
def token_operator_action(
    token_id: int,
    action: str,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("operator", "admin")),
):
    normalized = action.lower().replace("_", "-")
    if normalized not in ("recall", "start", "complete", "no-show"):
        raise HTTPException(status_code=404, detail=f"Unsupported token action: {action}")

    with queue_lock:
        now = utcnow()
        process_expired_no_shows(db, now=now)
        token = db.query(Token).options(joinedload(Token.counter)).filter(Token.id == token_id).first()
        if not token:
            raise HTTPException(status_code=404, detail="Token not found")

        cname = token.counter.name if token.counter else "Counter"

        if normalized == "recall":
            if token.status != "called":
                raise HTTPException(status_code=400, detail="Only a called token can be recalled")
            # Original grace-period deadline continues so recall cannot reset the timer
            token.called_at = now
            db.add(
                Event(
                    token_id=token.id,
                    type="recalled",
                    reason=f"Recalled by {cname} (original deadline continues)",
                    created_at=now,
                )
            )

        elif normalized == "start":
            if token.status not in ("called", "waiting"):
                raise HTTPException(status_code=400, detail=f"Cannot start service from status '{token.status}'")
            token.status = "serving"
            if not token.called_at:
                token.called_at = now
            token.started_at = now
            db.add(Event(token_id=token.id, type="started", reason=f"Service started at {cname}", created_at=now))

        elif normalized == "complete":
            if token.status not in ("serving", "called"):
                raise HTTPException(status_code=400, detail=f"Cannot complete token from status '{token.status}'")
            token.status = "completed"
            if not token.started_at:
                token.started_at = token.called_at or now
            token.completed_at = now
            db.add(Event(token_id=token.id, type="completed", reason=f"Completed at {cname}", created_at=now))

        elif normalized == "no-show":
            if token.status != "called":
                raise HTTPException(status_code=400, detail="Only a called token can be marked no-show")
            token.status = "no_show"
            token.no_show_at = now
            token.completed_at = now
            token.no_show_reason = "Marked no-show by operator"
            db.add(Event(token_id=token.id, type="no_show", reason=f"Manual no-show at {cname}", created_at=now))

        db.commit()
        try:
            if normalized == "start":
                notify_service_started(db, token, cname, now=now)
            elif normalized == "complete":
                notify_service_completed(db, token, now=now)
                evaluate_queue_notifications(db, counter_id=token.counter_id, now=now)
            elif normalized == "no-show":
                notify_no_show_expired(db, token, now=now)
                evaluate_queue_notifications(db, counter_id=token.counter_id, now=now)
            db.commit()
        except Exception:
            pass
        return _build_token_out(db, token, now=now)


@app.get("/dashboard", response_model=DashboardOut)
def get_dashboard(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    process_expired_no_shows(db)
    now = utcnow()
    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    one_hour_ago = now - timedelta(hours=1)
    two_hours_ago = now - timedelta(hours=2)

    counters = (
        db.query(Counter)
        .options(joinedload(Counter.service_links).joinedload(CounterService.service))
        .order_by(Counter.id.asc())
        .all()
    )
    counter_details = [_build_counter_detail(db, c, now=now) for c in counters]

    waiting_tokens = (
        db.query(Token)
        .options(joinedload(Token.service), joinedload(Token.counter))
        .filter(Token.status == "waiting")
        .all()
    )
    serving_total = db.query(Token).filter(Token.status == "serving").count()
    called_total = db.query(Token).filter(Token.status == "called").count()

    completed_today = (
        db.query(Token)
        .filter(Token.status == "completed", Token.completed_at >= start_of_day)
        .all()
    )
    served_last_hour = sum(1 for t in completed_today if t.completed_at and t.completed_at >= one_hour_ago)

    # Wait times across waiting + today's served tokens
    current_waits = [(now - t.created_at).total_seconds() / 60.0 for t in waiting_tokens]
    completed_waits = [
        ((t.called_at or t.completed_at) - t.created_at).total_seconds() / 60.0
        for t in completed_today
        if (t.called_at or t.completed_at)
    ]
    recent_completed_waits = [
        ((t.called_at or t.completed_at) - t.created_at).total_seconds() / 60.0
        for t in completed_today
        if t.completed_at and t.completed_at >= one_hour_ago and (t.called_at or t.completed_at)
    ]
    prior_completed_waits = [
        ((t.called_at or t.completed_at) - t.created_at).total_seconds() / 60.0
        for t in completed_today
        if t.completed_at and two_hours_ago <= t.completed_at < one_hour_ago and (t.called_at or t.completed_at)
    ]

    all_waits = current_waits + completed_waits
    avg_wait = round(sum(all_waits) / len(all_waits), 1) if all_waits else 0.0
    max_wait = round(max(all_waits), 1) if all_waits else 0.0

    recent_avg = (
        sum(recent_completed_waits + current_waits) / len(recent_completed_waits + current_waits)
        if (recent_completed_waits or current_waits)
        else avg_wait
    )
    prior_avg = sum(prior_completed_waits) / len(prior_completed_waits) if prior_completed_waits else recent_avg
    avg_wait_delta = round(recent_avg - prior_avg, 1)

    # Queue length over the past 2 hours (every 15 minutes)
    all_today_tokens = db.query(Token).filter(Token.created_at >= start_of_day).all()
    queue_series: List[TimeSeriesPoint] = []
    for mins_back in range(90, -1, -15):
        point_t = now - timedelta(minutes=mins_back)
        q_at_t = 0
        s_at_t = 0
        for tok in all_today_tokens:
            if tok.created_at <= point_t:
                end_t = tok.called_at or tok.completed_at
                if tok.status == "waiting" or (end_t is None) or (end_t > point_t):
                    q_at_t += 1
                if tok.status == "completed" and tok.completed_at and tok.completed_at <= point_t:
                    s_at_t += 1
        label = "Now" if mins_back == 0 else point_t.strftime("%H:%M")
        queue_series.append(TimeSeriesPoint(label=label, queue_length=q_at_t, served_count=s_at_t))

    # Alerts (PRD / SCREEN_SPECS: wait over 30 min, counter paused with queue, high crowd forecast)
    alerts: List[AlertOut] = []
    over_30_tokens = [t for t in waiting_tokens if is_over_30_min(t, now=now)]
    if over_30_tokens:
        nums = ", ".join(t.number for t in over_30_tokens[:4])
        alerts.append(
            AlertOut(
                id="alert-over-30",
                severity="danger",
                title=f"{len(over_30_tokens)} token(s) waiting over 30 min",
                description=f"Escalated to next call priority: {nums}.",
            )
        )

    unassigned = [t for t in waiting_tokens if t.counter_id is None]
    if unassigned:
        alerts.append(
            AlertOut(
                id="alert-unassigned",
                severity="danger",
                title=f"{len(unassigned)} waiting token(s) have no open counter",
                description="Open an eligible counter to serve queued customers.",
            )
        )

    for cd in counter_details:
        if cd.status != "open" and cd.queue_length > 0:
            alerts.append(
                AlertOut(
                    id=f"alert-paused-{cd.id}",
                    severity="warning",
                    title=f"{cd.name} is {cd.status} with {cd.queue_length} queued",
                    description="Waiting tokens should be reassigned or counter reopened.",
                )
            )

    forecast = compute_forecast(db, now=now)
    high_hours = [h for h in forecast.next_4_hours if h.crowd_level == "High"]
    if high_hours:
        alerts.append(
            AlertOut(
                id="alert-forecast-high",
                severity="warning",
                title=f"High crowd forecast at {high_hours[0].hour_label}",
                description=forecast.suggestion,
            )
        )

    recent_ev = (
        db.query(Event)
        .options(joinedload(Event.token))
        .order_by(Event.created_at.desc(), Event.id.desc())
        .limit(12)
        .all()
    )
    recent_events = [
        {
            "id": e.id,
            "token_number": e.token.number if e.token else "-",
            "type": e.type,
            "reason": e.reason,
            "created_at": e.created_at.isoformat(),
        }
        for e in recent_ev
    ]

    return DashboardOut(
        branch_name=BRANCH_NAME,
        crowd_level=get_crowd_level_from_waiting(len(waiting_tokens)),
        waiting_total=len(waiting_tokens),
        serving_total=serving_total,
        called_total=called_total,
        avg_wait_minutes=avg_wait,
        avg_wait_delta=avg_wait_delta,
        max_wait_minutes=max_wait,
        served_today=len(completed_today),
        served_last_hour=served_last_hour,
        counters=counter_details,
        alerts=alerts,
        queue_series=queue_series,
        recent_events=recent_events,
        updated_at=now,
    )


@app.get("/heatmap", response_model=HeatmapOut)
def get_heatmap(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("operator", "admin")),
):
    process_expired_no_shows(db)
    return build_heatmap(db)


@app.get("/predictions/overview", response_model=PredictionOverviewOut)
def get_prediction_overview(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    process_expired_no_shows(db)
    return build_prediction_overview(db)


@app.get("/predictions/{token_id}", response_model=PredictionOut)
def get_token_prediction(token_id: str, db: Session = Depends(get_db)):
    process_expired_no_shows(db)
    query = db.query(Token).options(joinedload(Token.service), joinedload(Token.counter))
    token = None
    if token_id.isdigit():
        token = query.filter(Token.id == int(token_id)).first()
    if token is None:
        token = query.filter(Token.number == token_id.strip().upper()).first()
    if not token:
        raise HTTPException(status_code=404, detail="Token not found")
    return predict_token_wait(db, token)


@app.get("/forecast", response_model=ForecastOut)
def get_forecast(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    return compute_forecast(db)


@app.post("/simulate", response_model=SimulationOut)
def simulate(
    req: SimulationRequest,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    return run_simulation(db, req)


@app.get("/display", response_model=DisplayOut)
def get_display(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("display", "operator", "admin")),
):
    process_expired_no_shows(db)
    now = utcnow()
    counters = (
        db.query(Counter)
        .options(joinedload(Counter.service_links).joinedload(CounterService.service))
        .order_by(Counter.id.asc())
        .all()
    )
    counter_details = [_build_counter_detail(db, c, now=now) for c in counters]

    called_tokens = (
        db.query(Token)
        .options(joinedload(Token.service), joinedload(Token.counter))
        .filter(Token.status.in_(["called", "serving"]))
        .order_by(Token.called_at.desc(), Token.id.desc())
        .all()
    )
    # Prefer status == 'called' for the hero "NOW CALLING" banner, fallback to most recently called/serving
    calling_only = [t for t in called_tokens if t.status == "called"]
    hero = calling_only[0] if calling_only else (called_tokens[0] if called_tokens else None)

    waiting_total = db.query(Token).filter(Token.status == "waiting").count()

    return DisplayOut(
        branch_name=BRANCH_NAME,
        crowd_level=get_crowd_level_from_waiting(waiting_total),
        now_calling=_token_to_brief(hero, now=now) if hero else None,
        calling_list=[_token_to_brief(t, now=now) for t in calling_only],
        counters=counter_details,
        updated_at=now,
    )


@app.get("/settings/no-show", response_model=NoShowSettingsOut)
def get_no_show_settings(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("operator", "admin")),
):
    return NoShowSettingsOut(
        grace_period_seconds=get_grace_period_seconds(db),
        min_seconds=MIN_GRACE_SECONDS,
        max_seconds=MAX_GRACE_SECONDS,
    )


@app.patch("/settings/no-show", response_model=NoShowSettingsOut)
def update_no_show_settings(
    req: NoShowSettingsPatch,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    saved = set_grace_period_seconds(db, req.grace_period_seconds)
    return NoShowSettingsOut(
        grace_period_seconds=saved,
        min_seconds=MIN_GRACE_SECONDS,
        max_seconds=MAX_GRACE_SECONDS,
    )


@app.post("/demo/reset")
def reset_demo(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    with queue_lock:
        seed_database(db, with_demo_activity=True, force_reset=True)
    return {"status": "reset", "message": "Demo data reset to initial branch setup"}


@app.post("/admin/advertisements", response_model=AdvertisementOut, status_code=201)
def create_advertisement(
    req: AdvertisementCreate,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("admin")),
):
    if req.target_service is not None:
        service = db.query(Service).filter(Service.code == req.target_service).first()
        if service is None:
            raise HTTPException(
                status_code=400,
                detail=f"Target service code {req.target_service} does not exist",
            )
    payload = req.model_dump()
    if payload.get("bank_id") is None:
        payload["bank_id"] = 1
    ad = Advertisement(
        **payload,
        approval_status="approved",
        approved_by=user.username,
        approved_at=utcnow(),
        created_by=user.username,
    )
    db.add(ad)
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.get("/admin/advertisements", response_model=List[AdvertisementOut])
def list_advertisements(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    ads = db.query(Advertisement).order_by(Advertisement.id.desc()).all()
    return _ad_stats(db, ads)


@app.get("/admin/advertisements/analytics", response_model=AdAnalyticsOut)
def get_advertisement_analytics(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    ads = db.query(Advertisement).order_by(Advertisement.id.desc()).all()
    campaigns = _ad_stats(db, ads)
    impressions = sum(campaign.impressions for campaign in campaigns)
    clicks = sum(campaign.clicks for campaign in campaigns)
    spend = round(sum(campaign.estimated_spend for campaign in campaigns), 2)
    return AdAnalyticsOut(
        overview=AdOverviewOut(
            total_advertisements=len(campaigns),
            active_advertisements=sum(1 for campaign in campaigns if campaign.status == "active"),
            pending_approvals=sum(1 for campaign in campaigns if campaign.approval_status == "pending_approval"),
            total_impressions=impressions,
            total_clicks=clicks,
            overall_ctr=round((clicks / impressions) * 100, 2) if impressions else 0.0,
            total_estimated_spend=spend,
        ),
        campaigns=campaigns,
    )


@app.post("/admin/advertisements/{ad_id}/approve", response_model=AdvertisementOut)
def approve_advertisement(
    ad_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    ad.approval_status = "approved"
    ad.rejection_reason = None
    ad.approved_by = user.username
    ad.approved_at = utcnow()
    if ad.status in ("draft", "pending_approval", "rejected", "approved"):
        ad.status = "active"
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.post("/admin/advertisements/{ad_id}/reject", response_model=AdvertisementOut)
def reject_advertisement(
    ad_id: int,
    req: AdRejectRequest,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    ad.approval_status = "rejected"
    ad.rejection_reason = req.reason.strip()
    ad.status = "rejected"
    ad.approved_by = user.username
    ad.approved_at = utcnow()
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


def _require_ad_owner_or_admin(ad: Advertisement, user: AuthUser) -> None:
    if user.role == "admin":
        return
    if user.role == "bank_manager" and user.bank_id is not None and ad.bank_id == user.bank_id:
        return
    raise HTTPException(status_code=403, detail="You do not have access to this bank's advertisement")


@app.post("/advertisements", response_model=AdvertisementOut, status_code=201)
def create_bank_advertisement(
    req: AdvertisementCreate,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    if req.target_service is not None:
        service = db.query(Service).filter(Service.code == req.target_service).first()
        if service is None:
            raise HTTPException(
                status_code=400,
                detail=f"Target service code {req.target_service} does not exist",
            )
    payload = req.model_dump()
    if user.role == "bank_manager":
        if user.bank_id is None:
            raise HTTPException(status_code=403, detail="Bank manager account has no bank assigned")
        payload["bank_id"] = user.bank_id
        requested_status = payload.get("status", "draft")
        if requested_status not in ("draft", "pending_approval"):
            requested_status = "pending_approval"
        payload["status"] = requested_status
        approval_status = "pending_approval"
        approved_by = None
        approved_at = None
    else:
        payload["bank_id"] = payload.get("bank_id") or 1
        approval_status = "approved"
        approved_by = user.username
        approved_at = utcnow()

    ad = Advertisement(
        **payload,
        approval_status=approval_status,
        approved_by=approved_by,
        approved_at=approved_at,
        created_by=user.username,
    )
    db.add(ad)
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.get("/advertisements", response_model=List[AdvertisementOut])
def list_bank_advertisements(
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    query = db.query(Advertisement).order_by(Advertisement.id.desc())
    if user.role == "bank_manager":
        query = query.filter(Advertisement.bank_id == user.bank_id)
    ads = query.all()
    return _ad_stats(db, ads)


@app.get("/advertisements/{ad_id}", response_model=AdvertisementOut)
def get_bank_advertisement(
    ad_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    _require_ad_owner_or_admin(ad, user)
    return _ad_stats(db, [ad])[0]


@app.get("/advertisements/{ad_id}/analytics", response_model=AdvertisementOut)
def get_single_advertisement_analytics(
    ad_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    _require_ad_owner_or_admin(ad, user)
    return _ad_stats(db, [ad])[0]


@app.post("/advertisements/{ad_id}/submit", response_model=AdvertisementOut)
def submit_advertisement_for_approval(
    ad_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    _require_ad_owner_or_admin(ad, user)
    ad.approval_status = "pending_approval"
    ad.status = "pending_approval"
    ad.rejection_reason = None
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.post("/advertisements/{ad_id}/status", response_model=AdvertisementOut)
def set_bank_advertisement_status(
    ad_id: int,
    req: AdStatusUpdate,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    _require_ad_owner_or_admin(ad, user)
    if user.role == "bank_manager" and req.status == "active" and ad.approval_status != "approved":
        raise HTTPException(status_code=400, detail="Only approved advertisements can be activated")
    ad.status = req.status
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.put("/advertisements/{ad_id}", response_model=AdvertisementOut)
@app.patch("/advertisements/{ad_id}", response_model=AdvertisementOut)
def update_bank_advertisement(
    ad_id: int,
    req: AdvertisementUpdate,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    _require_ad_owner_or_admin(ad, user)
    changes = req.model_dump(exclude_unset=True)
    if changes.get("target_service") is not None:
        service = db.query(Service).filter(Service.code == changes["target_service"]).first()
        if service is None:
            raise HTTPException(
                status_code=400,
                detail=f"Target service code {changes['target_service']} does not exist",
            )
    merged_start = changes.get("start_date", ad.start_date)
    merged_end = changes.get("end_date", ad.end_date)
    if merged_end < merged_start:
        raise HTTPException(status_code=400, detail="end_date must be on or after start_date")
    if user.role == "bank_manager" and changes.get("status") == "active" and ad.approval_status != "approved":
        raise HTTPException(status_code=400, detail="Only approved advertisements can be activated")
    for field, value in changes.items():
        setattr(ad, field, value)
    if user.role == "bank_manager" and any(
        k in changes for k in ("title", "description", "image_url", "destination_url")
    ):
        ad.approval_status = "pending_approval"
        ad.status = "pending_approval"
        ad.rejection_reason = None
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.delete("/advertisements/{ad_id}", status_code=204)
def delete_bank_advertisement(
    ad_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    _require_ad_owner_or_admin(ad, user)
    db.delete(ad)
    db.commit()


@app.patch("/admin/advertisements/{ad_id}", response_model=AdvertisementOut)
def update_advertisement(
    ad_id: int,
    req: AdvertisementUpdate,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    changes = req.model_dump(exclude_unset=True)
    if changes.get("target_service") is not None:
        service = db.query(Service).filter(Service.code == changes["target_service"]).first()
        if service is None:
            raise HTTPException(
                status_code=400,
                detail=f"Target service code {changes['target_service']} does not exist",
            )
    merged_start = changes.get("start_date", ad.start_date)
    merged_end = changes.get("end_date", ad.end_date)
    if merged_end < merged_start:
        raise HTTPException(status_code=400, detail="end_date must be on or after start_date")
    for field, value in changes.items():
        setattr(ad, field, value)
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.post("/admin/advertisements/{ad_id}/status", response_model=AdvertisementOut)
def update_advertisement_status(
    ad_id: int,
    req: AdStatusUpdate,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    ad.status = req.status
    ad.updated_at = utcnow()
    db.commit()
    db.refresh(ad)
    return _ad_stats(db, [ad])[0]


@app.delete("/admin/advertisements/{ad_id}", status_code=204)
def delete_advertisement(
    ad_id: int,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    ad = db.get(Advertisement, ad_id)
    if ad is None:
        raise HTTPException(status_code=404, detail="Advertisement not found")
    db.delete(ad)
    db.commit()


@app.post("/advertisements/{ad_id}/impressions")
@app.post("/advertisements/{ad_id}/impression")
def record_ad_impression(
    ad_id: int,
    req: AdEngagementRequest,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    token = db.query(Token).filter(Token.id == req.token_id).first()
    if token is None:
        raise HTTPException(status_code=404, detail="Token not found")
    _authorize_token_notifications(req.token_id, x_customer_token, credentials)
    ad = _get_active_ad(db, ad_id)
    recorded = _record_ad_event(
        db,
        ad,
        "impression",
        f"token:{req.token_id}",
        token_id=req.token_id,
        session_id=req.session_id,
    )
    return {"recorded": recorded, "duplicate": not recorded}


@app.post("/advertisements/{ad_id}/clicks")
@app.post("/advertisements/{ad_id}/click")
def record_ad_click(
    ad_id: int,
    req: AdEngagementRequest,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    token = db.query(Token).filter(Token.id == req.token_id).first()
    if token is None:
        raise HTTPException(status_code=404, detail="Token not found")
    _authorize_token_notifications(req.token_id, x_customer_token, credentials)
    ad = _get_active_ad(db, ad_id)
    recorded = _record_ad_event(
        db,
        ad,
        "click",
        f"token:{req.token_id}",
        token_id=req.token_id,
        session_id=req.session_id,
    )
    return {"recorded": recorded, "duplicate": not recorded}


# ---------------------------------------------------------------------------
# Advertising Pricing, Monthly Billing & Invoices
# ---------------------------------------------------------------------------


@app.get("/admin/billing/pricing", response_model=AdvertisingPricingOut)
def get_billing_pricing(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin", "bank_manager")),
):
    return AdvertisingPricingOut.model_validate(get_or_create_pricing(db))


@app.put("/admin/billing/pricing", response_model=AdvertisingPricingOut)
def update_billing_pricing(
    req: AdvertisingPricingUpdate,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("admin")),
):
    row = update_pricing(db, req.cpm_rate, req.cpc_rate, req.tax_percent, user.username)
    return AdvertisingPricingOut.model_validate(row)


@app.get("/admin/billing/overview", response_model=AdminBillingOverviewOut)
def get_admin_billing_overview(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    return build_admin_billing_overview(db)


@app.get("/admin/billing/invoices", response_model=List[AdvertisingInvoiceOut])
def list_admin_invoices(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    invoices = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .order_by(AdvertisingInvoice.billing_month.desc(), AdvertisingInvoice.id.desc())
        .all()
    )
    return [invoice_to_out(inv) for inv in invoices]


@app.post("/admin/billing/generate")
def generate_billing_invoices(
    req: InvoiceGenerateRequest,
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    try:
        created, skipped = generate_monthly_invoices(db, req.billing_month, bank_id=req.bank_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    created_ids = [c.id for c in created]
    loaded = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .filter(AdvertisingInvoice.id.in_(created_ids))
        .all()
        if created_ids
        else []
    )
    return {
        "billing_month": req.billing_month,
        "generated_count": len(loaded),
        "skipped_bank_ids": skipped,
        "invoices": [invoice_to_out(inv) for inv in loaded],
    }


@app.post("/admin/billing/invoices/{invoice_id}/mark-paid", response_model=AdvertisingInvoiceOut)
def mark_admin_invoice_paid(
    invoice_id: int,
    req: InvoiceMarkPaidRequest,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("admin")),
):
    inv = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .filter(AdvertisingInvoice.id == invoice_id)
        .first()
    )
    if inv is None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if inv.status == "paid":
        raise HTTPException(status_code=400, detail="Invoice is already marked as paid")
    if inv.status == "cancelled":
        raise HTTPException(status_code=400, detail="Cannot pay a cancelled invoice")
    updated = mark_invoice_paid(
        db,
        inv,
        transaction_id=req.transaction_id,
        recorded_by=user.username,
        paid_date=req.paid_date,
        notes=req.notes,
    )
    return invoice_to_out(updated)


@app.get("/billing/summary", response_model=BankBillingSummaryOut)
def get_bank_billing_summary(
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    bank_id = user.bank_id or 1
    return build_bank_billing_summary(db, bank_id)


@app.get("/billing/invoices", response_model=List[AdvertisingInvoiceOut])
def list_billing_invoices(
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    query = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .order_by(AdvertisingInvoice.billing_month.desc(), AdvertisingInvoice.id.desc())
    )
    if user.role == "bank_manager":
        query = query.filter(AdvertisingInvoice.bank_id == user.bank_id)
    return [invoice_to_out(inv) for inv in query.all()]


@app.get("/billing/invoices/{invoice_id}", response_model=AdvertisingInvoiceOut)
def get_billing_invoice(
    invoice_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    inv = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .filter(AdvertisingInvoice.id == invoice_id)
        .first()
    )
    if inv is None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if user.role == "bank_manager" and inv.bank_id != user.bank_id:
        raise HTTPException(status_code=403, detail="Access denied for another bank's invoice")
    return invoice_to_out(inv)


@app.get("/billing/invoices/{invoice_id}/download")
def download_billing_invoice_pdf(
    invoice_id: int,
    db: Session = Depends(get_db),
    user: AuthUser = Depends(require_role("bank_manager", "admin")),
):
    inv = (
        db.query(AdvertisingInvoice)
        .options(joinedload(AdvertisingInvoice.bank), joinedload(AdvertisingInvoice.payments))
        .filter(AdvertisingInvoice.id == invoice_id)
        .first()
    )
    if inv is None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if user.role == "bank_manager" and inv.bank_id != user.bank_id:
        raise HTTPException(status_code=403, detail="Access denied for another bank's invoice")
    inv_out = invoice_to_out(inv)
    pdf_bytes = render_invoice_pdf(inv_out)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{inv_out.invoice_number}.pdf"'
        },
    )


def _authorize_token_notifications(
    token_id: int,
    x_customer_token: Optional[str],
    credentials: Optional[HTTPAuthorizationCredentials],
) -> None:
    if credentials and credentials.scheme.lower() == "bearer" and credentials.credentials.strip():
        user = verify_access_token(credentials.credentials.strip())
        if user.role in ("admin", "operator"):
            return
    if x_customer_token and x_customer_token.strip():
        verify_customer_access_token(x_customer_token.strip(), expected_token_id=token_id)
        return
    raise HTTPException(
        status_code=403,
        detail="Customer notification credential required for this token",
    )


@app.get("/notifications/vapid-public-key")
def get_vapid_public_key():
    return {
        "configured": is_vapid_configured(),
        "public_key": VAPID_PUBLIC_KEY if is_vapid_configured() else None,
    }


@app.get("/notifications/analytics", response_model=NotificationAnalyticsOut)
def get_notification_analytics(
    db: Session = Depends(get_db),
    _: AuthUser = Depends(require_role("admin")),
):
    return build_notification_analytics(db)


@app.get("/notifications/{token_id}", response_model=NotificationListOut)
def get_token_notifications(
    token_id: int,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    token = db.query(Token).filter(Token.id == token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="Token not found")
    _authorize_token_notifications(token_id, x_customer_token, credentials)
    items = (
        db.query(Notification)
        .filter(Notification.token_id == token_id)
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .all()
    )
    unread_count = sum(1 for item in items if not item.is_read)
    return NotificationListOut(
        token_id=token_id,
        unread_count=unread_count,
        notifications=[NotificationOut.model_validate(item) for item in items],
    )


@app.patch("/notifications/{notification_id}/read", response_model=NotificationOut)
def mark_notification_read(
    notification_id: int,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    notif = db.query(Notification).filter(Notification.id == notification_id).first()
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found")
    _authorize_token_notifications(notif.token_id, x_customer_token, credentials)
    if not notif.is_read:
        notif.is_read = True
        db.commit()
        db.refresh(notif)
    return NotificationOut.model_validate(notif)


@app.post("/notifications/read-all/{token_id}")
def mark_all_notifications_read(
    token_id: int,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    token = db.query(Token).filter(Token.id == token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="Token not found")
    _authorize_token_notifications(token_id, x_customer_token, credentials)
    updated = (
        db.query(Notification)
        .filter(Notification.token_id == token_id, Notification.is_read == False)  # noqa: E712
        .update({"is_read": True}, synchronize_session=False)
    )
    db.commit()
    return {"token_id": token_id, "marked_read": int(updated)}


@app.post("/notifications/subscribe")
def subscribe_push_notifications(
    req: PushSubscriptionCreate,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    token = db.query(Token).filter(Token.id == req.token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="Token not found")
    _authorize_token_notifications(req.token_id, x_customer_token, credentials)
    if not req.endpoint.startswith("https://"):
        raise HTTPException(status_code=400, detail="Push endpoint must be an HTTPS URL")
    p256dh = req.keys.p256dh if req.keys else None
    auth_key = req.keys.auth if req.keys else None
    if not p256dh or not auth_key:
        raise HTTPException(status_code=400, detail="Push subscription keys (p256dh, auth) are required")

    existing = (
        db.query(PushSubscription)
        .filter(PushSubscription.token_id == req.token_id, PushSubscription.endpoint == req.endpoint)
        .first()
    )
    if existing:
        existing.p256dh = p256dh
        existing.auth = auth_key
        existing.is_active = True
    else:
        db.add(
            PushSubscription(
                token_id=req.token_id,
                endpoint=req.endpoint,
                p256dh=p256dh,
                auth=auth_key,
                is_active=True,
                created_at=utcnow(),
            )
        )
    db.commit()
    return {"subscribed": True, "token_id": req.token_id}


@app.delete("/notifications/subscribe")
def unsubscribe_push_notifications(
    req: PushSubscriptionDelete,
    x_customer_token: Optional[str] = Header(default=None, alias="X-Customer-Token"),
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    db: Session = Depends(get_db),
):
    token = db.query(Token).filter(Token.id == req.token_id).first()
    if not token:
        raise HTTPException(status_code=404, detail="Token not found")
    _authorize_token_notifications(req.token_id, x_customer_token, credentials)
    query = db.query(PushSubscription).filter(PushSubscription.token_id == req.token_id)
    if req.endpoint:
        query = query.filter(PushSubscription.endpoint == req.endpoint)
    deactivated = query.update({"is_active": False}, synchronize_session=False)
    db.commit()
    return {"unsubscribed": True, "deactivated": int(deactivated)}
