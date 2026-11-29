import os
import time
from collections import defaultdict
from fastapi import Header, HTTPException, Request
import jwt
import httpx


RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "60"))
_request_buckets: dict[str, list[float]] = defaultdict(list)


def check_rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    window = [t for t in _request_buckets[ip] if now - t < 60.0]
    if len(window) >= RATE_LIMIT_PER_MIN:
        raise HTTPException(status_code=429, detail="Rate limit exceeded. Please try again shortly.")
    window.append(now)
    _request_buckets[ip] = window


def verify_supabase_jwt(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header.")
    token = authorization.split(" ", 1)[1].strip()
    secret = os.getenv("SUPABASE_JWT_SECRET", "")
    try:
        if secret:
            payload = jwt.decode(token, secret, algorithms=["HS256"], options={"verify_aud": False})
        else:
            # Fallback decode without signature when local dev secret is unset (still rejects malformed/expired)
            payload = jwt.decode(token, options={"verify_signature": False, "verify_exp": True})
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid access token.")

    app_meta = payload.get("app_metadata") or {}
    role = str(app_meta.get("role") or "").lower().strip()
    if app_meta.get("is_superadmin") is True:
        role = "superadmin"
    if role not in ("superadmin", "admin", "teacher"):
        raise HTTPException(status_code=403, detail="Only MSWDO admins and teachers may generate official reports.")

    return {"user_id": payload.get("sub"), "role": role, "token": token}


async def fetch_supabase_rows(table: str, user_token: str, params: dict | None = None) -> list[dict]:
    supabase_url = os.getenv("SUPABASE_URL", "").rstrip("/")
    anon_key = os.getenv("SUPABASE_ANON_KEY", "")
    if not supabase_url or not anon_key:
        return []

    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {user_token}",
        "Accept": "application/json",
    }
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(f"{supabase_url}/rest/v1/{table}", headers=headers, params=params or {"select": "*"})
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=f"Database query failed for {table}.")
        return resp.json()


async def log_report_export(user_token: str, report_key: str, filters: dict) -> None:
    supabase_url = os.getenv("SUPABASE_URL", "").rstrip("/")
    anon_key = os.getenv("SUPABASE_ANON_KEY", "")
    if not supabase_url or not anon_key:
        return
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {user_token}",
        "Content-Type": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            await client.post(
                f"{supabase_url}/rest/v1/rpc/log_event",
                headers=headers,
                json={"p_action": "report_export_docx", "p_target_type": report_key, "p_metadata": filters},
            )
    except Exception:
        pass
