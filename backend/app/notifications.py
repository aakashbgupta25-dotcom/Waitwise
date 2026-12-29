import base64
from datetime import datetime
import json
import os
import time
from typing import Dict, List, Optional
from urllib.parse import urlparse

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from .models import Counter, Notification, PushSubscription, Service, Token, utcnow
from .prediction import predict_token_wait
from .queue_logic import order_counter_waiting_queue
from .schemas import NotificationAnalyticsOut

WAIT_CHANGE_THRESHOLD_MINUTES = 5.0
LOW_TIME_WARNING_SECONDS = 30
MAX_NOTIFICATIONS_PER_TOKEN = 40

VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "").strip()
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY", "").strip()
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:support@waitwise.app").strip()


def is_vapid_configured() -> bool:
    return bool(VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64url_decode(val: str) -> bytes:
    padding = "=" * (-len(val) % 4)
    return base64.urlsafe_b64decode(val + padding)


def _load_vapid_private_key() -> ec.EllipticCurvePrivateKey:
    raw = _b64url_decode(VAPID_PRIVATE_KEY)
    if len(raw) == 32:
        val = int.from_bytes(raw, "big")
        return ec.derive_private_key(val, ec.SECP256R1())
    return serialization.load_der_private_key(raw, password=None)  # type: ignore[return-value]


def _build_vapid_headers(endpoint: str) -> dict[str, str]:
    parsed = urlparse(endpoint)
    aud = f"{parsed.scheme}://{parsed.netloc}"
    header = _b64url_encode(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode("utf-8"))
    claims = _b64url_encode(
        json.dumps(
            {"aud": aud, "exp": int(time.time()) + 12 * 3600, "sub": VAPID_SUBJECT},
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{claims}".encode("ascii")
    priv = _load_vapid_private_key()
    der_sig = priv.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    # Convert DER (r, s) to raw 64-byte IEEE P1363 format required by JWS ES256
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

    r, s = decode_dss_signature(der_sig)
    raw_sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    jwt_token = f"{header}.{claims}.{_b64url_encode(raw_sig)}"
    return {
        "Authorization": f"vapid t={jwt_token}, k={VAPID_PUBLIC_KEY}",
        "TTL": "120",
    }


def _encrypt_webpush_payload(payload_bytes: bytes, p256dh_b64: str, auth_b64: str) -> bytes:
    """RFC 8291 aes128gcm Web Push payload encryption."""
    ua_pub_bytes = _b64url_decode(p256dh_b64)
    auth_secret = _b64url_decode(auth_b64)
    ua_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub_bytes)

    as_priv = ec.generate_private_key(ec.SECP256R1())
    as_pub_bytes = as_priv.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )

    shared_secret = as_priv.exchange(ec.ECDH(), ua_pub)
    salt = os.urandom(16)

    key_info = b"WebPush: info\x00" + ua_pub_bytes + as_pub_bytes
    ikm = HKDF(algorithm=hashes.SHA256(), length=32, salt=auth_secret, info=key_info).derive(shared_secret)
    cek = HKDF(algorithm=hashes.SHA256(), length=16, salt=salt, info=b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(algorithm=hashes.SHA256(), length=12, salt=salt, info=b"Content-Encoding: nonce\x00").derive(ikm)

    padded = payload_bytes + b"\x02"
    ciphertext = AESGCM(cek).encrypt(nonce, padded, None)
    rs = (4096).to_bytes(4, "big")
    idlen = bytes([len(as_pub_bytes)])
    return salt + rs + idlen + as_pub_bytes + ciphertext


def _send_push_to_subscription(sub: PushSubscription, title: str, message: str, token_id: int) -> bool:
    if not is_vapid_configured():
        return False
    if not sub.p256dh or not sub.auth:
        sub.last_error = "Missing Web Push encryption keys"
        return False

    payload = json.dumps(
        {"title": title, "body": message, "tokenId": token_id, "url": f"/token/{token_id}"}
    ).encode("utf-8")
    encrypted = _encrypt_webpush_payload(payload, sub.p256dh, sub.auth)
    headers = _build_vapid_headers(sub.endpoint)
    headers["Content-Encoding"] = "aes128gcm"
    headers["Content-Type"] = "application/octet-stream"

    resp = httpx.post(sub.endpoint, content=encrypted, headers=headers, timeout=5.0)
    if resp.status_code in (200, 201, 202):
        sub.last_error = None
        return True
    if resp.status_code in (404, 410):
        sub.is_active = False
        sub.last_error = f"Subscription expired ({resp.status_code})"
        return False
    sub.last_error = f"Push gateway returned {resp.status_code}"
    return False


def create_notification(
    db: Session,
    token_id: int,
    event_type: str,
    title: str,
    message: str,
    dedupe_key: str,
    now: Optional[datetime] = None,
) -> Optional[Notification]:
    """
    Creates an in-app notification if `dedupe_key` does not already exist,
    and attempts Web Push delivery without ever blocking the caller.
    """
    now = now or utcnow()
    existing = db.query(Notification.id).filter(Notification.dedupe_key == dedupe_key).first()
    if existing:
        return None

    subs = (
        db.query(PushSubscription)
        .filter(PushSubscription.token_id == token_id, PushSubscription.is_active.is_(True))
        .all()
    )

    if not subs:
        push_status = "no_subscription"
    elif not is_vapid_configured():
        push_status = "not_configured"
    else:
        any_sent = False
        any_failed = False
        for sub in subs:
            try:
                if _send_push_to_subscription(sub, title, message, token_id):
                    any_sent = True
                else:
                    any_failed = True
            except Exception as exc:
                sub.last_error = str(exc)[:200]
                any_failed = True
        if any_sent:
            push_status = "sent"
        elif any_failed:
            push_status = "failed"
        else:
            push_status = "no_subscription"

    notif = Notification(
        token_id=token_id,
        event_type=event_type,
        title=title,
        message=message,
        dedupe_key=dedupe_key,
        is_read=False,
        push_status=push_status,
        created_at=now,
    )
    db.add(notif)
    db.flush()

    # Enforce per-token retention policy
    total_for_token = db.query(Notification.id).filter(Notification.token_id == token_id).count()
    if total_for_token > MAX_NOTIFICATIONS_PER_TOKEN:
        excess = (
            db.query(Notification)
            .filter(Notification.token_id == token_id)
            .order_by(Notification.created_at.asc(), Notification.id.asc())
            .limit(total_for_token - MAX_NOTIFICATIONS_PER_TOKEN)
            .all()
        )
        for old in excess:
            db.delete(old)

    return notif


def notify_token_created(db: Session, token: Token, service: Service, now: Optional[datetime] = None) -> None:
    create_notification(
        db,
        token_id=token.id,
        event_type="token_created",
        title="WaitWise – Token Generated",
        message=f"Your token {token.number} has been successfully generated for {service.name}.",
        dedupe_key=f"{token.id}:token_created",
        now=now,
    )
    if token.predicted_wait_minutes is not None and token.last_notified_wait_minutes is None:
        token.last_notified_wait_minutes = float(token.predicted_wait_minutes)


def notify_token_called(
    db: Session,
    token: Token,
    counter_name: str,
    grace_seconds: int,
    now: Optional[datetime] = None,
) -> None:
    cycle_key = token.called_at.isoformat() if token.called_at else str(int((now or utcnow()).timestamp()))
    create_notification(
        db,
        token_id=token.id,
        event_type="token_called",
        title="Your Turn Is Now!",
        message=(
            f"Please proceed to {counter_name}. "
            f"You have {grace_seconds} seconds to reach the counter."
        ),
        dedupe_key=f"{token.id}:token_called:{cycle_key}",
        now=now,
    )


def notify_counter_changed(
    db: Session,
    token: Token,
    old_counter_id: Optional[int],
    new_counter_id: Optional[int],
    new_counter_name: str,
    now: Optional[datetime] = None,
) -> None:
    if old_counter_id == new_counter_id or new_counter_id is None:
        return
    now = now or utcnow()
    # One notification per distinct transition timestamp/counter pair
    bucket = int(now.timestamp())
    create_notification(
        db,
        token_id=token.id,
        event_type="counter_changed",
        title="Counter Changed",
        message=f"Your token has been reassigned to {new_counter_name}. Please proceed there.",
        dedupe_key=f"{token.id}:counter_changed:{old_counter_id}:{new_counter_id}:{bucket}",
        now=now,
    )


def notify_service_started(db: Session, token: Token, counter_name: str, now: Optional[datetime] = None) -> None:
    create_notification(
        db,
        token_id=token.id,
        event_type="service_started",
        title="Service Started",
        message=f"Your service has started at {counter_name}.",
        dedupe_key=f"{token.id}:service_started",
        now=now,
    )


def notify_service_completed(db: Session, token: Token, now: Optional[datetime] = None) -> None:
    create_notification(
        db,
        token_id=token.id,
        event_type="service_completed",
        title="Service Completed",
        message="Your banking service has been completed. Thank you for using WaitWise.",
        dedupe_key=f"{token.id}:service_completed",
        now=now,
    )


def notify_no_show_warning(db: Session, token: Token, counter_name: str, now: Optional[datetime] = None) -> None:
    if not token.no_show_deadline:
        return
    create_notification(
        db,
        token_id=token.id,
        event_type="no_show_warning",
        title="Please Reach Your Counter",
        message=f"Your token may expire soon. Please reach {counter_name} immediately.",
        dedupe_key=f"{token.id}:no_show_warning:{token.no_show_deadline.isoformat()}",
        now=now,
    )


def notify_no_show_expired(db: Session, token: Token, now: Optional[datetime] = None) -> None:
    create_notification(
        db,
        token_id=token.id,
        event_type="no_show_expired",
        title="Token Marked as No-Show",
        message="Your token was marked as No-Show because the allowed arrival time expired.",
        dedupe_key=f"{token.id}:no_show_expired",
        now=now,
    )


def evaluate_queue_notifications(
    db: Session,
    counter_id: Optional[int] = None,
    service_id: Optional[int] = None,
    now: Optional[datetime] = None,
) -> None:
    """
    Evaluates waiting tokens for turn-approaching (<=2 ahead) and meaningful
    wait-time changes (>= 5 min increase or decrease) without spamming.
    """
    now = now or utcnow()
    query = (
        db.query(Token)
        .options(joinedload(Token.service), joinedload(Token.counter))
        .filter(Token.status == "waiting")
    )
    if counter_id is not None:
        query = query.filter(Token.counter_id == counter_id)
    elif service_id is not None:
        query = query.filter(Token.service_id == service_id)

    waiting_tokens = query.all()
    if not waiting_tokens:
        return

    # Group by counter to order once per counter
    by_counter: Dict[Optional[int], List[Token]] = {}
    for tok in waiting_tokens:
        by_counter.setdefault(tok.counter_id, []).append(tok)

    for cid, toks in by_counter.items():
        if cid is not None:
            ctr = db.query(Counter).filter(Counter.id == cid).first()
            if ctr:
                ordered = order_counter_waiting_queue(ctr, toks, now=now)
            else:
                ordered = toks
        else:
            ordered = toks

        for idx, tok in enumerate(ordered):
            # Turn approaching when 1 or 2 positions away (or 0 ahead if counter currently busy)
            if idx <= 2 and tok.counter_id is not None:
                cname = tok.counter.name if tok.counter else "assigned counter"
                create_notification(
                    db,
                    token_id=tok.id,
                    event_type="turn_approaching",
                    title="Your Turn Is Approaching!",
                    message=f"Your turn is approaching. Please stay near {cname}.",
                    dedupe_key=f"{tok.id}:turn_approaching:waiting",
                    now=now,
                )

            pred = predict_token_wait(db, tok, now=now)
            if pred.estimated_wait_minutes is None:
                continue
            current_est = float(pred.estimated_wait_minutes)
            baseline = tok.last_notified_wait_minutes
            if baseline is None:
                baseline = tok.predicted_wait_minutes
            if baseline is None:
                tok.last_notified_wait_minutes = current_est
                continue

            delta = current_est - float(baseline)
            if delta >= WAIT_CHANGE_THRESHOLD_MINUTES:
                est_int = round(current_est)
                create_notification(
                    db,
                    token_id=tok.id,
                    event_type="wait_increased",
                    title="Waiting Time Updated",
                    message=f"Your estimated waiting time has increased to approximately {est_int} minutes.",
                    dedupe_key=f"{tok.id}:wait_increased:{est_int}",
                    now=now,
                )
                tok.last_notified_wait_minutes = current_est
            elif delta <= -WAIT_CHANGE_THRESHOLD_MINUTES and current_est > 0:
                est_int = max(1, round(current_est))
                create_notification(
                    db,
                    token_id=tok.id,
                    event_type="wait_reduced",
                    title="Good News! Your Wait Is Reduced",
                    message=f"Your estimated waiting time is now approximately {est_int} minutes.",
                    dedupe_key=f"{tok.id}:wait_reduced:{est_int}",
                    now=now,
                )
                tok.last_notified_wait_minutes = current_est


def evaluate_called_warnings(db: Session, now: Optional[datetime] = None) -> None:
    """Emits a one-time low-time warning when a called token has <= 30s left."""
    now = now or utcnow()
    called_tokens = (
        db.query(Token)
        .options(joinedload(Token.counter))
        .filter(Token.status == "called", Token.no_show_deadline.isnot(None))
        .all()
    )
    for tok in called_tokens:
        if not tok.no_show_deadline:
            continue
        rem = (tok.no_show_deadline - now).total_seconds()
        if 0 < rem <= LOW_TIME_WARNING_SECONDS:
            cname = tok.counter.name if tok.counter else "your counter"
            notify_no_show_warning(db, tok, cname, now=now)


def build_notification_analytics(db: Session) -> NotificationAnalyticsOut:
    total = db.query(Notification.id).count()
    unread = db.query(Notification.id).filter(Notification.is_read.is_(False)).count()
    push_sent = db.query(Notification.id).filter(Notification.push_status == "sent").count()
    push_failed = db.query(Notification.id).filter(Notification.push_status == "failed").count()
    active_subs = db.query(PushSubscription.id).filter(PushSubscription.is_active.is_(True)).count()

    rows = (
        db.query(Notification.event_type, func.count(Notification.id))
        .group_by(Notification.event_type)
        .all()
    )
    by_type = {etype: int(cnt) for etype, cnt in rows}

    return NotificationAnalyticsOut(
        total_notifications=total,
        unread_notifications=unread,
        push_sent_count=push_sent,
        push_failed_count=push_failed,
        active_subscriptions_count=active_subs,
        by_event_type=by_type,
    )
