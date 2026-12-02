from datetime import date

from fastapi import APIRouter, HTTPException, Query

from ..dependencies import DB, LanguageID
from ..models import Language
from ..schemas import Statistics
from ..services.statistics import immersion_statistics

router = APIRouter(tags=["Statistics"])


@router.get("/{language_id}/statistics", response_model=Statistics)
def statistics(language_id: LanguageID, today: date, db: DB, days: int = Query(7, ge=1, le=30)):
    if today.toordinal() < max(days, 7):
        raise HTTPException(422, "The requested reporting period starts before year 1.")
    result = immersion_statistics(db, language_id, today, days)
    result["daily_goal_minutes"] = db.get(Language, language_id).daily_goal_minutes
    return result
