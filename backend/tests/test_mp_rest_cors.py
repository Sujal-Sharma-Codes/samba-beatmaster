"""The REST API's CORS list is unchanged by default and only widens when the new environment switches are set."""
import importlib
import sys

import pytest
from fastapi.testclient import TestClient


def load_app(monkeypatch, **env):
    for k in ("SAMBA_CORS_ORIGINS", "SAMBA_MP_LAN"):
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    sys.modules.pop("api.app", None)
    return importlib.import_module("api.app").app


def acao(app, origin):
    r = TestClient(app).get("/health", headers={"Origin": origin})
    assert r.status_code == 200 and r.json()["status"] == "ok"
    return r.headers.get("access-control-allow-origin")


def test_default_origins_exactly_as_before(monkeypatch):
    app = load_app(monkeypatch)
    for o in ("http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"):
        assert acao(app, o) == o
    assert acao(app, "http://192.168.1.20:5173") is None
    assert acao(app, "https://evil.example") is None


def test_lan_switch_allows_private_networks_only(monkeypatch):
    app = load_app(monkeypatch, SAMBA_MP_LAN="1")
    assert acao(app, "http://192.168.1.20:5173") == "http://192.168.1.20:5173"
    assert acao(app, "http://10.0.0.5:4173") == "http://10.0.0.5:4173"
    assert acao(app, "http://172.20.1.2:5173") == "http://172.20.1.2:5173"
    assert acao(app, "http://8.8.8.8:5173") is None
    assert acao(app, "http://172.40.1.2:5173") is None
    assert acao(app, "https://evil.example") is None


def test_extra_origin_list(monkeypatch):
    app = load_app(monkeypatch, SAMBA_CORS_ORIGINS="https://battle.example.org, http://demo.local:5173")
    assert acao(app, "https://battle.example.org") == "https://battle.example.org"
    assert acao(app, "http://demo.local:5173") == "http://demo.local:5173"
    assert acao(app, "https://other.example.org") is None


def teardown_module(module):
    sys.modules.pop("api.app", None)
