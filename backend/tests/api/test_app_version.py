from fastapi.testclient import TestClient

from app.config import Settings
from app.main import app


def test_app_version_uses_builtin_release_by_default(monkeypatch):
    for key in (
        "app_latest_version",
        "app_latest_version_code",
        "app_min_supported_version_code",
        "app_download_url",
        "app_release_notes",
    ):
        monkeypatch.delenv(f"AITASK_{key.upper()}", raising=False)
    monkeypatch.setattr("app.api.app_meta.settings", Settings(_env_file=None))

    response = TestClient(app).get("/app/version")

    assert response.status_code == 200
    assert response.json() == {
        "latest_version": "1.0.0",
        "latest_version_code": 1,
        "min_supported_version_code": 1,
        "download_url": None,
        "release_notes": "",
    }


def test_app_version_is_public_when_passcode_is_enabled(monkeypatch):
    monkeypatch.setenv("AITASK_APP_LATEST_VERSION", "1.3.0")
    monkeypatch.setenv("AITASK_APP_LATEST_VERSION_CODE", "13")
    monkeypatch.setenv("AITASK_APP_MIN_SUPPORTED_VERSION_CODE", "9")
    monkeypatch.setenv("AITASK_APP_DOWNLOAD_URL", "https://example.com/pathwise.apk")
    monkeypatch.setenv("AITASK_APP_RELEASE_NOTES", "优化离线体验")
    monkeypatch.setattr("app.api.app_meta.settings", Settings(_env_file=None))
    monkeypatch.setattr("app.config.settings.access_passcode", "test-passcode")
    client = TestClient(app)

    response = client.get("/app/version", headers={"Origin": "http://localhost:3000"})

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert response.json() == {
        "latest_version": "1.3.0",
        "latest_version_code": 13,
        "min_supported_version_code": 9,
        "download_url": "https://example.com/pathwise.apk",
        "release_notes": "优化离线体验",
    }
    assert client.get("/projects/").status_code == 401
