"""Cookie-authorized pairing and bearer-only playback synchronization."""
import secrets
import time
from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from ..db_session import DB
from ..models import Activity, Language
from ..schemas import LanguageRead, Title
from ..security import User, digest

router = APIRouter(prefix="/api/extension", tags=["Browser extension"])
HexSecret = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
DEVICE_WRITES = {"/api/extension/exchange", "/api/extension/sync", "/api/extension/disconnect"}


class Approval(BaseModel):
    challenge: HexSecret


class Exchange(BaseModel):
    code: HexSecret
    verifier: HexSecret


class Playback(BaseModel):
    record_id: UUID
    revision: int = Field(gt=0, le=2**53-1)
    video: str = Field(pattern=r"^[A-Za-z0-9_-]{11}$")
    title: Title
    day: date
    seconds: int = Field(ge=0, le=90000)
    language_id: int


@router.post("/approve")
def approve(data: Approval, user: User, db: DB):
    now = int(time.time())
    code = secrets.token_hex(32)
    db.execute(text("DELETE FROM extension_codes WHERE expires <= :now"), {"now": now})
    db.execute(text("INSERT INTO extension_codes VALUES (:digest,:challenge,:expires,:owner)"),
               dict(digest=digest(code), challenge=data.challenge, expires=now+300, owner=user.id))
    db.commit()
    return {"code": code}


@router.post("/exchange")
def exchange(data: Exchange, db: DB):
    owner = db.scalar(text("""DELETE FROM extension_codes WHERE digest=:code
        AND challenge=:challenge AND expires>:now RETURNING account_id"""),
        dict(code=digest(data.code), challenge=digest(data.verifier), now=int(time.time())))
    if owner is None:
        raise HTTPException(401, "Invalid or expired approval code.")
    token = secrets.token_hex(32)
    db.execute(text("INSERT INTO extension_devices VALUES (:token,:owner)"),
               dict(token=digest(token), owner=owner))
    db.commit()
    return {"token": token}


def device(request: Request, db: DB):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    key = digest(token)
    owner = db.scalar(text("SELECT account_id FROM extension_devices WHERE digest=:key"), {"key": key})
    if scheme.lower() != "bearer" or owner is None:
        raise HTTPException(401, "Reconnect the extension to Polyglotta.")
    return owner, key


Device = Annotated[tuple[int, str], Depends(device)]


@router.post("/disconnect", status_code=204)
def disconnect(connection: Device, db: DB):
    db.execute(text("DELETE FROM extension_devices WHERE digest=:key"), {"key": connection[1]})
    db.commit()


@router.get("/languages", response_model=list[LanguageRead])
def languages(connection: Device, db: DB):
    return db.scalars(select(Language).where(Language.account_id == connection[0]).order_by(Language.id)).all()


@router.post("/sync", status_code=204)
def sync(data: Playback, connection: Device, db: DB):
    params = dict(owner=connection[0], record=str(data.record_id), revision=data.revision,
                  video=data.video, day=data.day.isoformat(), seconds=data.seconds)
    row = db.execute(text("""SELECT * FROM extension_records WHERE
        account_id=:owner AND record_id=:record"""), params).mappings().first()
    if row and row["revision"] >= data.revision:
        return
    if row and (row["video"] != data.video or row["day"] != params["day"] or row["seconds"] > data.seconds):
        raise HTTPException(409, "Inconsistent playback checkpoint.")
    language = db.get(Language, data.language_id)
    if language is None or language.account_id != connection[0]:
        raise HTTPException(404, "Choose a tracked language.")
    activity = db.get(Activity, row["activity_id"]) if row and row["activity_id"] else None
    if data.seconds >= 60 and (activity or not row or row["seconds"] < 60):
        if activity is None:
            activity = Activity(kind="video", day=params["day"],
                                url="https://www.youtube.com/watch?v=" + data.video)
            db.add(activity)
        activity.language_id = language.id
        activity.title = data.title
        activity.minutes = data.seconds // 60
        db.flush()
    db.execute(text("""INSERT INTO extension_records VALUES
        (:owner,:record,:revision,:seconds,:video,:day,:activity)
        ON CONFLICT(account_id,record_id) DO UPDATE SET revision=excluded.revision,
        seconds=excluded.seconds, activity_id=excluded.activity_id"""),
        {**params, "activity": activity.id if activity else None})
    db.commit()
