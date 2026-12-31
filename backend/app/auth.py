import base64
from dataclasses import dataclass
import hashlib
import hmac
import json
import os
import time
from typing import Dict, Optional, Set
from fastapi import Depends, HTTPException, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

AUTH_SECRET = os.getenv("CROWDGUARD_AUTH_SECRET", "crowdguard-dev-secret-change-in-prod").encode("utf-8")
TOKEN_TTL_SECONDS = 60 * 60 * 12  # 12 hours

bearer_scheme = HTTPBearer(
    auto_error=False,
    description="Enter the access_token returned by POST /auth/login",
)

ROLE_PERMISSIONS: Dict[str, Set[str]] = {
    "admin": {"admin", "operator", "display"},
    "operator": {"operator", "display"},
    "display": {"display"},
    "bank_manager": {"bank_manager"},
}


@dataclass
class AuthUser:
    username: str
    role: str
    display_name: str
    bank_id: Optional[int] = None
    bank_name: Optional[str] = None


def _hash_password(password: str, salt: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return dk.hex()


# Default staff accounts (passwords overridable via environment variables)
_USERS_DB: Dict[str, dict] = {
    "operator": {
        "role": "operator",
        "display_name": "Counter Operator",
        "salt": "cg-op-salt",
        "password_hash": _hash_password(os.getenv("CROWDGUARD_OPERATOR_PASS", "operator123"), "cg-op-salt"),
    },
    "admin": {
        "role": "admin",
        "display_name": "Branch Manager",
        "salt": "cg-adm-salt",
        "password_hash": _hash_password(os.getenv("CROWDGUARD_ADMIN_PASS", "admin123"), "cg-adm-salt"),
    },
    "display": {
        "role": "display",
        "display_name": "Lobby TV Display",
        "salt": "cg-tv-salt",
        "password_hash": _hash_password(os.getenv("CROWDGUARD_DISPLAY_PASS", "display123"), "cg-tv-salt"),
    },
    "bank_civic": {
        "role": "bank_manager",
        "display_name": "Civic Central Bank Manager",
        "bank_id": 1,
        "bank_name": "Civic Central Bank",
        "salt": "cg-bank1-salt",
        "password_hash": _hash_password(os.getenv("WAITWISE_BANK_PASS", "bank123"), "cg-bank1-salt"),
    },
    "bank_metro": {
        "role": "bank_manager",
        "display_name": "Metro National Bank Manager",
        "bank_id": 2,
        "bank_name": "Metro National Bank",
        "salt": "cg-bank2-salt",
        "password_hash": _hash_password(os.getenv("WAITWISE_BANK_PASS", "bank123"), "cg-bank2-salt"),
    },
}


def authenticate_user(username: str, password: str) -> Optional[AuthUser]:
    key = username.strip().lower()
    rec = _USERS_DB.get(key)
    if not rec:
        return None
    candidate = _hash_password(password, rec["salt"])
    if not hmac.compare_digest(candidate, rec["password_hash"]):
        return None
    return AuthUser(
        username=key,
        role=rec["role"],
        display_name=rec["display_name"],
        bank_id=rec.get("bank_id"),
        bank_name=rec.get("bank_name"),
    )


def create_access_token(user: AuthUser) -> str:
    payload = {
        "sub": user.username,
        "role": user.role,
        "name": user.display_name,
        "bank_id": user.bank_id,
        "bank_name": user.bank_name,
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(AUTH_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_access_token(token: str) -> AuthUser:
    auth_headers = {"WWW-Authenticate": "Bearer"}
    try:
        b64, sig = token.split(".", 1)
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid authentication token", headers=auth_headers)

    expected_sig = hmac.new(AUTH_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(status_code=401, detail="Invalid authentication signature", headers=auth_headers)

    padding = "=" * (-len(b64) % 4)
    try:
        data = json.loads(base64.urlsafe_b64decode(b64 + padding).decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=401, detail="Malformed authentication token", headers=auth_headers)

    if int(data.get("exp", 0)) < int(time.time()):
        raise HTTPException(
            status_code=401,
            detail="Session expired. Please sign in again.",
            headers=auth_headers,
        )

    return AuthUser(
        username=str(data["sub"]),
        role=str(data["role"]),
        display_name=str(data.get("name", data["sub"])),
        bank_id=data.get("bank_id"),
        bank_name=data.get("bank_name"),
    )


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
) -> AuthUser:
    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not credentials.credentials.strip()
    ):
        raise HTTPException(
            status_code=401,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return verify_access_token(credentials.credentials.strip())


def require_role(*required_roles: str):
    required = set(required_roles)

    def _dependency(user: AuthUser = Depends(get_current_user)) -> AuthUser:
        granted = ROLE_PERMISSIONS.get(user.role, set())
        if not (granted & required):
            raise HTTPException(
                status_code=403,
                detail=f"Role '{user.role}' does not have permission for this screen",
            )
        return user

    return _dependency


def create_customer_access_token(token_id: int) -> str:
    payload = {
        "tid": int(token_id),
        "scope": "customer_token",
        "exp": int(time.time()) + (60 * 60 * 24),
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(AUTH_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_customer_access_token(customer_token: str, expected_token_id: Optional[int] = None) -> int:
    try:
        b64, sig = customer_token.split(".", 1)
    except ValueError:
        raise HTTPException(status_code=403, detail="Invalid customer token credential")

    expected_sig = hmac.new(AUTH_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(status_code=403, detail="Invalid customer token signature")

    padding = "=" * (-len(b64) % 4)
    try:
        data = json.loads(base64.urlsafe_b64decode(b64 + padding).decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=403, detail="Malformed customer token credential")

    if data.get("scope") != "customer_token" or int(data.get("exp", 0)) < int(time.time()):
        raise HTTPException(status_code=403, detail="Customer token credential expired")

    tid = int(data["tid"])
    if expected_token_id is not None and tid != int(expected_token_id):
        raise HTTPException(status_code=403, detail="Access denied for this token")
    return tid
