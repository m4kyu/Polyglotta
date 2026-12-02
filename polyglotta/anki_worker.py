"""Use a separate Anki client collection for review snapshots and outgoing notes."""
from datetime import datetime, timedelta
from hashlib import sha1
from html import escape
import json
import time

from anki.collection import Collection
from anki.sync_pb2 import SyncAuth
from sqlalchemy import bindparam, case, column, func, select, table, update
from sqlalchemy.dialects import sqlite

from .models import AnkiExport, AnkiLink


# These tables belong to Anki's replica, which its backend opens and manages.
cards = table("cards", *(column(name) for name in ("id", "nid", "odid", "did", "queue", "type")))
reviews = table("revlog", *(column(name) for name in ("id", "cid", "ease", "time", "type")))
notes = table("notes", column("id"), column("guid"))
deck_id = func.coalesce(func.nullif(cards.c.odid, 0), cards.c.did)
review_cards = reviews.join(cards, cards.c.id == reviews.c.cid)
review_types = reviews.c.type.between(0, 3)
anki_dialect = sqlite.dialect(paramstyle="qmark")


def collection_rows(col, statement):
    # Run the compiled query through Anki's existing connection and transaction.
    query = statement.compile(dialect=anki_dialect, compile_kwargs={"render_postcompile": True})
    return col.db.all(query.string, *(query.params[key] for key in query.positiontup))


def snapshot(col):
    cutoff = datetime.fromtimestamp(col.sched.day_cutoff)
    today = cutoff.date() - timedelta(days=1)
    # Use local calendar midnights/rollover across daylight saving transitions.
    start = cutoff - timedelta(days=180)
    decks = [{"id": d.id, "name": d.name} for d in col.decks.all_names_and_ids(include_filtered=False)]
    cutoff_ms = int(cutoff.timestamp() * 1000)
    rows = collection_rows(
        col,
        select(deck_id, reviews.c.id, reviews.c.ease, reviews.c.time)
        .select_from(review_cards)
        .where(reviews.c.id >= int(start.timestamp() * 1000), reviews.c.id < cutoff_ms,
               reviews.c.ease.between(1, 4), review_types),
    )
    totals = {}
    dayparts = {}
    for deck, stamp, rating, millis in rows:
        local = datetime.fromtimestamp(stamp/1000)
        day = local.date() - timedelta(days=int(local.time() < cutoff.time()))
        day_key = day.isoformat()
        period = (deck, day_key, local.hour // 6)
        dayparts[period] = dayparts.get(period, 0) + 1
        bucket = totals.setdefault((deck,day_key,rating),[0,0])
        bucket[0] += 1
        bucket[1] += millis
    week_start = cutoff - timedelta(days=today.weekday() + 1)
    # revlog.id is unique. Its minimum identifies the card/deck of the first
    # qualifying answer across all sibling cards on a note.
    first_success = (
        select(cards.c.nid, func.min(reviews.c.id).label("stamp"))
        .select_from(review_cards)
        .where(reviews.c.ease.in_((3, 4)), review_types)
        .group_by(cards.c.nid)
        .cte("first_success")
    )
    weekly_words = collection_rows(
        col,
        select(deck_id, func.count())
        .select_from(first_success.join(reviews, reviews.c.id == first_success.c.stamp)
                     .join(cards, cards.c.id == reviews.c.cid))
        .where(first_success.c.stamp >= int(week_start.timestamp() * 1000),
               first_success.c.stamp < cutoff_ms)
        .group_by(deck_id),
    )
    rank = case((cards.c.queue == -1, 0), (cards.c.type == 3, 4),
                (cards.c.type == 1, 3), (cards.c.type == 2, 2), else_=1)
    vocabulary = []
    for nid, deck, state in collection_rows(
        col, select(cards.c.nid, deck_id, func.max(rank)).group_by(cards.c.nid, deck_id)
    ):
        created = datetime.fromtimestamp(nid / 1000)
        day = created.date() - timedelta(days=int(created.time() < cutoff.time()))
        vocabulary.append([nid, deck, day.isoformat(), state])
    return {"vocabulary": vocabulary, "weekly_words": weekly_words, "decks": decks, "today": today.isoformat(),
            "dayparts": [[*key, count] for key, count in dayparts.items()],
            "reviews": [[*key,*value] for key,value in totals.items()]}


def add_export(col, job):
    if collection_rows(col, select(notes.c.id).where(notes.c.guid == job["guid"]).limit(1)):
        return True
    deck = col.decks.get(job["deck"], default=False)
    model = next((m for m in col.models.all() if m["type"] == 0 and
                  [f["name"] for f in m["flds"]] == ["Front","Back"] and len(m["tmpls"]) == 1), None)
    if not deck or deck["dyn"] or not model:
        return False
    note = col.new_note(model)
    note.guid = job["guid"]
    note["Front"] = escape(job["front"]).replace("\n","<br>")
    note["Back"] = escape(job["back"]).replace("\n","<br>")
    if job["url"]:
        note["Back"] += '<br>' + escape(job["url"])
    col.add_note(note, job["deck"])
    return True


def refresh(engine, link, jobs, secret, port):
    uid = link["account_id"]
    # The pinned official server derives its sync bearer key from the configured
    # username:PHC string. Keep that credential exclusively in the service directory.
    username = link["sync_username"] or f"p{uid}"
    key = sha1(f"{username}:{secret.read_text()}".encode()).hexdigest()
    auth = SyncAuth(hkey=key, endpoint=f"http://127.0.0.1:{port}/", io_timeout_secs=60)
    col = Collection(str(secret.parent/"collection.anki2"))
    try:
        if not link["updated"]:
            col.close_for_full_sync()
            col.full_upload_or_download(auth=auth, server_usn=None, upload=False)
            col.reopen(after_full_sync=True)
        out = col.sync_collection(auth, sync_media=False)
        states = []
        current_link = update(AnkiLink).where(
            AnkiLink.account_id == uid, AnkiLink.generation == link["generation"]
        )
        if out.required in (out.NORMAL_SYNC,out.NO_CHANGES):
            states = [
                {"job_guid": job["guid"],
                 "new_state": "Sent" if add_export(col, job) else "Check deck or note type"}
                for job in jobs
            ]
            if states:
                out = col.sync_collection(auth, sync_media=False)
        if out.required not in (out.NORMAL_SYNC,out.NO_CHANGES):
            with engine.begin() as db:
                db.execute(current_link.values(
                    paused=1, message="Full sync required. Ask the operator to reconcile your collection."
                ))
            return
        data = snapshot(col)
        with engine.begin() as db:
            if states:
                db.execute(update(AnkiExport).where(AnkiExport.guid == bindparam("job_guid"))
                           .values(state=bindparam("new_state")), states)
            db.execute(current_link.values(snapshot=json.dumps(data), updated=int(time.time()), message=None))
    finally:
        col.close()
