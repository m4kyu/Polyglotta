"""Cookie-authorized pairing and device-authenticated journal and Anki access."""
import secrets
import time
from datetime import date
from typing import Annotated
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from ..services import ollama
from ..db_session import DB
from ..models import Account, Activity, Card, Language
from ..schemas import CardText, LanguageRead, Title
from ..security import User, digest
from ..services.anki import export_decks, queue_card

router = APIRouter(prefix="/api/extension", tags=["Browser extension"])
HexSecret = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
DEVICE_WRITES = {"/api/extension/exchange", "/api/extension/sync", "/api/extension/disconnect", "/api/extension/cards", "/api/extension/translate"}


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


class StudyCard(BaseModel):
    request_id: UUID
    language_id: int
    deck: int
    front: CardText
    back: CardText
    video: str = Field(pattern=r"^[A-Za-z0-9_-]{11}$")
    seconds: int = Field(ge=0)


def study_owner(db, connection, language_id):
    owner = db.get(Account, connection[0])
    language = db.get(Language, language_id)
    if not language or language.account_id != owner.id:
        raise HTTPException(404, "Language unavailable.")
    return owner


@router.get("/decks")
def study_decks(language_id: int, connection: Device, db: DB):
    owner = study_owner(db, connection, language_id)
    return export_decks(db, owner, language_id)


@router.post("/cards", status_code=202)
def study_card(data: StudyCard, connection: Device, db: DB):
    owner = study_owner(db, connection, data.language_id)
    guid = uuid5(NAMESPACE_URL, f"polyglotta:study:{owner.id}:{data.request_id}").hex
    existing = db.scalar(text("SELECT state FROM anki_exports WHERE guid=:guid"), {"guid": guid})
    if existing:
        return {"state": existing}
    decks = export_decks(db, owner, data.language_id)
    if data.deck not in {deck["id"] for deck in decks}:
        raise HTTPException(409, "Select a mapped deck.")
    card = Card(extension_saved_at=int(time.time()), language_id=data.language_id, front=data.front, back=data.back,
                url=f"https://www.youtube.com/watch?v={data.video}&t={data.seconds}s")
    db.add(card)
    db.flush()
    state = queue_card(db, card, data.deck, guid, include_source=False)
    db.commit()
    return {"state": state}


@router.get("/models", response_model=list[str])
def study_models(connection: Device, db: DB):
    db.close()
    return ollama.models()


@router.post("/translate", response_model=ollama.Translation | ollama.UsageExamples)
def translate_selection(data: ollama.TranslationRequest, connection: Device, db: DB):
    db.close()
    if data.mode == "translation":
        return ollama.equivalents(data)
    if data.mode == "examples":
        return ollama.usage_examples(data)
    return ollama.translate(data)
