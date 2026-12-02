"""Account-scoped deck mappings and transactional export queue."""
import json

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert

from ..models import AnkiDeckMap, AnkiExport, AnkiLink, Language


def connection(db, user):
    return db.get(AnkiLink, user.id)


def assignments(db, user, decks):
    rows = db.execute(select(AnkiDeckMap.deck, AnkiDeckMap.language_id)
                      .join(Language).where(Language.account_id == user.id))
    roots = dict(rows.all())
    names = {deck["name"]: deck["id"] for deck in decks}
    owners = {}
    for deck in decks:
        parts = deck["name"].split("::")
        for n in range(len(parts), 0, -1):
            root = names.get("::".join(parts[:n]))
            if root in roots:
                owners[deck["id"]] = roots[root]
                break
    return roots, owners


def export_decks(db, user, language_id):
    link = connection(db, user)
    if not link or not link.snapshot or link.paused:
        raise HTTPException(409, "Check your Anki connection before exporting.")
    decks = json.loads(link.snapshot)["decks"]
    owners = assignments(db, user, decks)[1]
    return [deck for deck in decks if owners.get(deck["id"]) == language_id]


def queue_card(db, card, deck, guid, *, include_source=True):
    statement = insert(AnkiExport).values(
        card_id=card.id, guid=guid, deck=deck, front=card.front, back=card.back,
        url=card.url if include_source else None,
    )
    db.execute(statement.on_conflict_do_update(
        index_elements=[AnkiExport.card_id],
        set_={"deck": statement.excluded.deck, "state": "Queued"},
        where=AnkiExport.state == "Check deck or note type",
    ))
    return db.scalar(select(AnkiExport.state).where(AnkiExport.card_id == card.id))
