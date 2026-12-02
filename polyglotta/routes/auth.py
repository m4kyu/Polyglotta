import secrets
import time
from contextlib import contextmanager
from threading import BoundedSemaphore

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.dialects.sqlite import insert

from ..db_session import DB
from ..models import Account, Attempt, LoginSession
from ..security import (COOKIE, LIFETIME, Credentials, PasswordInput, User, digest,
                        current_account, dummy_hash, hasher, matches)

router = APIRouter(prefix="/api", tags=["Accounts"])


# Bound concurrent memory-hard operations after releasing SQLite.
password_slots = BoundedSemaphore(2)


@contextmanager
def password_work():
    if not password_slots.acquire(blocking=False):
        raise HTTPException(503, "Authentication is busy. Try again shortly.", headers={"Retry-After": "1"})
    try:
        yield
    finally:
        password_slots.release()


def charge(db, limits):
    """Count attempts inside the request's SQLite write transaction."""
    now = int(time.time())
    db.execute(delete(Attempt).where(Attempt.expires <= now))
    for key, maximum in limits:
        attempt = db.get(Attempt, digest(key))
        if attempt is None:
            db.add(Attempt(key=digest(key), count=1, expires=now + 900))
        elif attempt.count >= maximum:
            raise HTTPException(429, "Too many attempts. Try again later.",
                                headers={"Retry-After": str(attempt.expires - now)})
        else:
            attempt.count += 1


def profile(account):
    return {"id": account.id, "username": account.username}


def sign_in(db, request, response, account):
    now = int(time.time())
    old = digest(request.cookies.get(COOKIE, ""))
    db.execute(delete(LoginSession).where(
        (LoginSession.expires <= now) | (LoginSession.digest == old)))
    token = secrets.token_urlsafe(32)
    db.add(LoginSession(digest=digest(token), account_id=account.id, expires=now + LIFETIME))
    db.commit()
    response.set_cookie(COOKIE, token, max_age=LIFETIME, secure=True,
                        httponly=True, samesite="lax", path="/")
    return profile(account)


@router.post("/auth/register", status_code=201)
def register(data: Credentials, request: Request, response: Response, db: DB):
    with password_work():
        charge(db, [(f"register:{request.client.host}", 10)])
        db.commit()
        encoded = hasher.hash(data.password.get_secret_value())
    db.connection(execution_options={"sqlite_write": True})
    account = db.scalar(insert(Account).values(username=data.username, password_hash=encoded)
                        .on_conflict_do_nothing(index_elements=[Account.username]).returning(Account))
    if account is None:
        raise HTTPException(409, "Username unavailable.")
    return sign_in(db, request, response, account)


@router.post("/auth/login")
def login(data: Credentials, request: Request, response: Response, db: DB):
    with password_work():
        charge(db, [(f"ip:{request.client.host}", 50), (f"user:{data.username.lower()}", 10)])
        snapshot = db.execute(select(Account.id, Account.password_hash)
                              .where(Account.username == data.username)).one_or_none()
        db.commit()
        password = data.password.get_secret_value()
        if not matches(snapshot.password_hash if snapshot else dummy_hash, password) or snapshot is None:
            raise HTTPException(401, "Invalid username or password.")
        replacement = hasher.hash(password) if hasher.check_needs_rehash(snapshot.password_hash) else None
    db.connection(execution_options={"sqlite_write": True})
    account = db.scalar(select(Account).where(Account.id == snapshot.id,
                                              Account.password_hash == snapshot.password_hash))
    if account is None:
        raise HTTPException(401, "Invalid username or password.")
    if replacement:
        account.password_hash = replacement
    return sign_in(db, request, response, account)


@router.get("/auth/me")
def me(user: User):
    return profile(user)


def signed_out():
    response = Response(status_code=204)
    response.delete_cookie(COOKIE, secure=True, httponly=True, samesite="lax")
    return response


@router.post("/auth/logout")
def logout(request: Request, db: DB):
    db.execute(delete(LoginSession).where(LoginSession.digest == digest(request.cookies.get(COOKIE, ""))))
    db.commit()
    return signed_out()


@router.delete("/account", status_code=204)
def remove(data: PasswordInput, request: Request, db: DB, user: User):
    with password_work():
        charge(db, [(f"ip:{request.client.host}", 50), (f"user:{user.username.lower()}", 10)])
        owner_id, encoded = user.id, user.password_hash
        db.commit()
        db.expire_all()
        if not matches(encoded, data.password.get_secret_value()):
            raise HTTPException(403, "Incorrect password.")
    db.connection(execution_options={"sqlite_write": True})
    account = current_account(request, db)
    if account.id != owner_id or account.password_hash != encoded:
        raise HTTPException(403, "Account credentials changed.")
    db.delete(account)
    db.commit()
    return signed_out()
