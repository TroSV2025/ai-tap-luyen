from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import settings
from .db import Base, SessionLocal, engine
from .routers import assignments, attempts, auth, classes, criteria, faces, users, videos


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        criteria.seed_defaults(db)
    yield


app = FastAPI(title="AI tập luyện (alpha)", version="0.2.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"])
for r in (auth, users, classes, criteria, assignments, attempts, faces, videos):
    app.include_router(r.router)


@app.get("/api/health")
def health():
    return {"ok": True}


# Phục vụ giao diện đã build (frontend/dist) từ cùng máy chủ, nếu có
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (DIST / "index.html").exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")
    if (DIST / "models").exists():
        app.mount("/models", StaticFiles(directory=DIST / "models"), name="models")
    if (DIST / "mediapipe").exists():
        app.mount("/mediapipe", StaticFiles(directory=DIST / "mediapipe"), name="mediapipe")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = DIST / path
        if path and f.is_file() and DIST in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(DIST / "index.html")

