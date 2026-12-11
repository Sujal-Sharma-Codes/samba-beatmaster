"""Leaderboard HTTP API (FastAPI TestClient). Uses only the leaderboard router, on a temporary database."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from leaderboard import router as lr
from leaderboard import store as lb


def body(**kw):
    d = dict(player_id="player-aaaa-1111", display_name="Ana", run_id="run-00000001", song_id="song1", song_name="Gravity Parade",
             difficulty="normal", mode="normal", chart_version=lb.CHART_VERSION, section_type="full", seed=None, score=10000,
             accuracy=90.0, max_combo=100, notes=200, grade="A", completed=True, auto=False)
    d.update(kw)
    return d


@pytest.fixture
def client(tmp_path):
    lb.configure(str(tmp_path / "api.sqlite3"))
    lr._hits.clear()
    app = FastAPI()
    app.include_router(lr.router)
    yield TestClient(app)
    lb.configure(None)


def test_submit_then_read_back(client):
    r = client.post("/api/leaderboard/submit", json=body())
    assert r.status_code == 200 and r.json()["improved"] is True and r.json()["personal_best"]["rank"] == 1
    b = client.get("/api/leaderboard", params={"kind": "song", "song_id": "song1", "difficulty": "normal", "player_id": "player-aaaa-1111"}).json()
    assert b["entries"][0]["name"] == "Ana" and b["me"]["rank"] == 1 and "player_id" not in b["entries"][0]


def test_bad_and_incomplete_submissions_are_rejected(client):
    assert client.post("/api/leaderboard/submit", json=body(completed=False)).status_code == 422
    assert client.post("/api/leaderboard/submit", json=body(score=10**9)).status_code == 422
    assert client.post("/api/leaderboard/submit", json={"score": 1}).status_code == 422
    assert client.get("/api/leaderboard", params={"kind": "nope"}).status_code == 422
    assert client.get("/api/leaderboard", params={"kind": "difficulty"}).status_code == 422
    assert client.get("/api/leaderboard", params={"limit": 101}).status_code == 422


def test_duplicate_and_rate_limit(client):
    assert client.post("/api/leaderboard/submit", json=body()).json()["duplicate"] is False
    assert client.post("/api/leaderboard/submit", json=body()).json()["duplicate"] is True
    codes = [client.post("/api/leaderboard/submit", json=body(run_id=f"run-{i:08d}", score=i)).status_code for i in range(30)]
    assert 429 in codes


def test_personal_options_status(client):
    client.post("/api/leaderboard/submit", json=body())
    assert client.get("/api/leaderboard/personal", params={"player_id": "player-aaaa-1111"}).json()["best"]["score"] == 10000
    assert client.get("/api/leaderboard/options").json()["boards"][0]["song_id"] == "song1"
    st = client.get("/api/leaderboard/status").json()
    assert st["database"] == "sqlite" and st["records"] == 1
