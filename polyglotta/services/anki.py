"""Account-scoped deck mappings and transactional export queue."""
import json

from fastapi import HTTPException
from sqlalchemy import text


def connection(db, user):
    return db.execute(text("SELECT * FROM anki_links WHERE account_id=:id"),
                      {"id": user.id}).mappings().first()


def assignments(db, user, decks):
    rows = db.execute(text("""SELECT deck, language_id FROM anki_maps JOIN languages
        ON id=language_id WHERE account_id=:id"""), {"id": user.id})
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
    if not link or not link["snapshot"] or link["paused"]:
        raise HTTPException(409, "Check your Anki connection before exporting.")
    decks = json.loads(link["snapshot"])["decks"]
    owners = assignments(db, user, decks)[1]
    return [deck for deck in decks if owners.get(deck["id"]) == language_id]


def queue_card(db, card, deck, guid, *, include_source=True):
    db.execute(text("""INSERT INTO anki_exports(card_id,guid,deck,front,back,url)
        VALUES(:id,:guid,:deck,:front,:back,:url) ON CONFLICT(card_id) DO UPDATE
        SET deck=excluded.deck,state='Queued' WHERE state='Check deck or note type'"""),
        {"id": card.id, "guid": guid, "deck": deck,
         "front": card.front, "back": card.back, "url": card.url if include_source else None})
    return db.scalar(text("SELECT state FROM anki_exports WHERE card_id=:id"), {"id": card.id})
