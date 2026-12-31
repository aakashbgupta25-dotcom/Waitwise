from datetime import timedelta
from sqlalchemy.orm import Session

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
    Service,
    Token,
    utcnow,
)
from .queue_logic import recommend_counter


def _seed_banks_and_pricing(db: Session) -> None:
    if db.query(Bank).count() == 0:
        db.add_all(
            [
                Bank(id=1, name="Civic Central Bank", code="CCB", contact_email="ads@civicbank.example"),
                Bank(id=2, name="Metro National Bank", code="MNB", contact_email="marketing@metrobank.example"),
            ]
        )
        db.commit()
    if db.query(AdvertisingPricing).count() == 0:
        db.add(AdvertisingPricing(cpm_rate=100.0, cpc_rate=2.0, tax_percent=0.0))
        db.commit()


def _seed_advertisements(db: Session) -> None:
    _seed_banks_and_pricing(db)
    if db.query(Advertisement).count() > 0:
        return
    today = utcnow().date()
    db.add_all(
        [
            Advertisement(
                bank_id=1,
                campaign_name="Civic High-Yield Savings",
                title="Open a Savings Account and Earn More",
                description="Explore high-yield savings options and enjoy digital banking with your bank.",
                image_url=None,
                destination_url="https://www.example.com/savings-offer",
                category="savings",
                start_date=today - timedelta(days=1),
                end_date=today + timedelta(days=30),
                status="active",
                approval_status="approved",
                approved_by="admin",
                approved_at=utcnow(),
                created_by="bank_civic",
                target_branch=None,
                target_service=None,
            ),
            Advertisement(
                bank_id=1,
                campaign_name="Civic Tax Saver FD",
                title="Fixed Deposit Tax Saver",
                description="Lock in your savings for a fixed term and enjoy predictable returns.",
                image_url=None,
                destination_url="https://www.example.com/fixed-deposit-offer",
                category="fixed_deposit",
                start_date=today - timedelta(days=1),
                end_date=today + timedelta(days=30),
                status="active",
                approval_status="approved",
                approved_by="admin",
                approved_at=utcnow(),
                created_by="bank_civic",
                target_branch=None,
                target_service="D",
            ),
        ]
    )
    db.commit()


def seed_database(db: Session, with_demo_activity: bool = True, force_reset: bool = False) -> None:
    if force_reset:
        db.query(AdvertisingPayment).delete()
        db.query(AdvertisingInvoice).delete()
        db.query(AdvertisementEvent).delete()
        db.query(Advertisement).delete()
        db.query(Event).delete()
        db.query(Token).delete()
        db.query(CounterService).delete()
        db.query(Counter).delete()
        db.query(Service).delete()
        db.commit()

    _seed_banks_and_pricing(db)

    if db.query(Service).count() > 0:
        if with_demo_activity:
            _seed_advertisements(db)
        return

    # 1. Seed Services (PRD Section 5)
    services_data = [
        ("D", "Cash deposit", 4),
        ("W", "Cash withdrawal", 3),
        ("A", "Account services", 8),
        ("V", "Document verification", 6),
    ]
    services = {}
    for code, name, mins in services_data:
        svc = Service(code=code, name=name, default_minutes=mins)
        db.add(svc)
        db.flush()
        services[code] = svc

    # 2. Seed Counters (PRD Section 5)
    counters_data = [
        ("C1", "open", 1.0, ["D", "W"]),
        ("C2", "open", 0.9, ["W"]),
        ("C3", "open", 1.1, ["D", "A"]),
        ("C4", "open", 1.0, ["A", "V"]),
    ]
    counters = {}
    for name, status, speed, svc_codes in counters_data:
        ctr = Counter(name=name, status=status, speed_factor=speed, last_called_priority=False)
        db.add(ctr)
        db.flush()
        for sc in svc_codes:
            db.add(CounterService(counter_id=ctr.id, service_id=services[sc].id))
        counters[name] = ctr

    db.commit()

    if not with_demo_activity:
        return

    now = utcnow()

    # 3. Seed realistic completed tokens from earlier today so Dashboard & Forecast look alive
    completed_samples = [
        ("W-001", "W", "C2", False, 95, 92, 91, 88),
        ("D-001", "D", "C1", False, 88, 84, 83, 79),
        ("A-001", "A", "C4", True, 82, 79, 78, 70),
        ("W-002", "W", "C2", False, 74, 71, 70, 67),
        ("D-002", "D", "C3", False, 65, 59, 58, 53),
        ("V-001", "V", "C4", False, 55, 48, 47, 41),
        ("W-003", "W", "C1", False, 48, 43, 42, 39),
        ("D-003", "D", "C1", True, 36, 33, 32, 27),
        ("A-002", "A", "C3", False, 30, 22, 21, 13),
        ("W-004", "W", "C2", False, 24, 20, 19, 16),
        ("V-002", "V", "C4", False, 18, 12, 11, 5),
    ]
    for num, scode, cname, prio, c_ago, cal_ago, st_ago, comp_ago in completed_samples:
        t = Token(
            number=num,
            service_id=services[scode].id,
            counter_id=counters[cname].id,
            priority=prio,
            priority_reason="Senior citizen" if prio else None,
            status="completed",
            recommendation_reason=f"Shortest wait for {services[scode].name}",
            created_at=now - timedelta(minutes=c_ago),
            called_at=now - timedelta(minutes=cal_ago),
            started_at=now - timedelta(minutes=st_ago),
            completed_at=now - timedelta(minutes=comp_ago),
        )
        db.add(t)
        db.flush()
        db.add(Event(token_id=t.id, type="created", reason="Joined queue", created_at=t.created_at))
        db.add(Event(token_id=t.id, type="completed", reason=f"Completed at {cname}", created_at=t.completed_at))

    # 4. Seed active serving/called tokens for TV Display & Operator Console
    active_samples = [
        ("W-005", "W", "C1", "serving", False, 9, 5, 4),
        ("W-006", "W", "C2", "serving", False, 7, 3, 2),
        ("D-004", "D", "C3", "called", False, 8, 1, None),
        ("A-003", "A", "C4", "serving", False, 11, 6, 5),
    ]
    for num, scode, cname, status, prio, c_ago, cal_ago, st_ago in active_samples:
        t = Token(
            number=num,
            service_id=services[scode].id,
            counter_id=counters[cname].id,
            priority=prio,
            status=status,
            recommendation_reason=f"Recommended {cname} for {services[scode].name}",
            created_at=now - timedelta(minutes=c_ago),
            called_at=now - timedelta(minutes=cal_ago),
            started_at=(now - timedelta(minutes=st_ago)) if st_ago is not None else None,
            no_show_deadline=(now + timedelta(seconds=90)) if status == "called" else None,
        )
        db.add(t)
        db.flush()
        db.add(Event(token_id=t.id, type="called", reason=f"Called by {cname}", created_at=t.called_at))

    # 5. Seed waiting tokens across counters using recommend_counter
    waiting_samples = [
        ("W-007", "W", False, None, 6),
        ("D-005", "D", False, None, 5),
        ("D-006", "D", True, "Senior citizen", 4),
        ("A-004", "A", False, None, 3),
        ("V-003", "V", False, None, 2),
        ("W-008", "W", False, None, 1),
    ]
    for num, scode, prio, p_reason, c_ago in waiting_samples:
        svc = services[scode]
        rec = recommend_counter(db, svc.id, now=now)
        t = Token(
            number=num,
            service_id=svc.id,
            counter_id=rec.counter.id if rec else None,
            priority=prio,
            priority_reason=p_reason,
            status="waiting",
            recommendation_reason=rec.reason if rec else "Waiting for eligible counter",
            created_at=now - timedelta(minutes=c_ago),
        )
        db.add(t)
        db.flush()
        db.add(Event(token_id=t.id, type="created", reason=t.recommendation_reason, created_at=t.created_at))

    _seed_advertisements(db)
