from pathlib import Path

from fastapi.testclient import TestClient

from api.app import app

client = TestClient(app)


def test_web_health_endpoint():
    response = client.get('/health')
    assert response.status_code == 200
    assert response.json()['status'] == 'ok'


def test_bundled_demo_contract_and_audio_are_available():
    analysis = client.get('/api/demo')
    audio = client.get('/api/demo/audio')
    assert analysis.status_code == 200
    assert analysis.json()['tempo']['bpm'] is not None
    assert len(analysis.json()['beats']) > 0
    assert audio.status_code == 200
    assert audio.headers['content-type'].startswith('audio/wav')
    assert len(audio.content) > 1000


def test_empty_audio_upload_is_rejected():
    response = client.post(
        '/api/analyze/upload',
        files={'file': ('empty.wav', b'', 'audio/wav')},
    )
    assert response.status_code == 400
    assert 'empty' in response.json()['detail'].lower()
