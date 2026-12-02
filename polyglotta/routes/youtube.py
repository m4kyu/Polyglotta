from typing import Annotated

from fastapi import APIRouter, HTTPException, Path

from ..db_session import DB
from ..services.youtube import MetadataUnavailable, video_metadata

router = APIRouter(prefix="/api/youtube", tags=["YouTube"])


@router.get("/{video_id}")
def metadata(video_id: Annotated[str, Path(pattern=r"^[A-Za-z0-9_-]{11}$")], db: DB):
    db.close()  # Release the authentication read transaction before the network call.
    try:
        return video_metadata(video_id)
    except MetadataUnavailable as error:
        raise HTTPException(502, "Video details unavailable.") from error
