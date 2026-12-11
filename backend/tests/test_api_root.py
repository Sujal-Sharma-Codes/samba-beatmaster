"""Opening the API's own address by mistake sends the player to the game instead of showing a bare JSON error."""
from fastapi.testclient import TestClient

from api.app import app


def test_root_redirects_to_the_web_app():
    r = TestClient(app).get("/", follow_redirects=False)
    assert r.status_code == 307
    assert r.headers["location"].endswith(":5173/")


def test_health_still_works():
    assert TestClient(app).get("/health").status_code == 200
