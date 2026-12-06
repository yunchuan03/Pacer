import asyncio
from unittest.mock import MagicMock, patch

import pytest

from app.models.ai_config import AIProvider, AITestRequest, AITestResponse
from app.services.ai_config_service import AIConfigService
from app.services.llm_client_factory import (
    normalize_openai_base_url,
    resolve_chat_completions_url,
)


class _DummyResponse:
    def __init__(self, status: int, json_data=None, text_data: str = ""):
        self.status = status
        self._json_data = json_data
        self._text_data = text_data

    async def json(self):
        if isinstance(self._json_data, Exception):
            raise self._json_data
        return self._json_data

    async def text(self):
        return self._text_data


class _DummyAsyncContext:
    def __init__(self, value):
        self.value = value

    async def __aenter__(self):
        return self.value

    async def __aexit__(self, exc_type, exc, tb):
        return False


class _DummyClientSession:
    def __init__(self, response: _DummyResponse, captured_calls: list, **kwargs):
        self._response = response
        self._captured_calls = captured_calls

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    def post(self, url, headers=None, json=None):
        self._captured_calls.append({"url": url, "headers": headers, "json": json})
        return _DummyAsyncContext(self._response)


def test_normalize_openai_base_url():
    assert normalize_openai_base_url("https://api.openai.com/v1/") == "https://api.openai.com/v1"
    assert (
        normalize_openai_base_url("https://ark.cn-beijing.volces.com/api/plan/v3/")
        == "https://ark.cn-beijing.volces.com/api/plan/v3"
    )
    assert (
        normalize_openai_base_url("https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions")
        == "https://ark.cn-beijing.volces.com/api/plan/v3"
    )
    assert (
        normalize_openai_base_url("https://ark.cn-beijing.volces.com/api/plan/v3/CHAT/COMPLETIONS/")
        == "https://ark.cn-beijing.volces.com/api/plan/v3"
    )
    assert normalize_openai_base_url("   ") == ""


def test_resolve_chat_completions_url():
    assert (
        resolve_chat_completions_url("https://ark.cn-beijing.volces.com/api/plan/v3")
        == "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions"
    )
    assert (
        resolve_chat_completions_url("https://ark.cn-beijing.volces.com/api/plan/v3/")
        == "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions"
    )
    assert (
        resolve_chat_completions_url("https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions/")
        == "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions"
    )
    with pytest.raises(ValueError, match="不能为空"):
        resolve_chat_completions_url("  ")


def test_custom_connection_appends_chat_completions():
    captured_calls = []
    dummy_response = _DummyResponse(status=200, json_data={"id": "resp-1", "model": "deepseek-v4.1-flash"})
    service = AIConfigService(db=MagicMock())
    request = AITestRequest(
        provider=AIProvider.CUSTOM,
        model_name="deepseek-v4.1-flash",
        api_key="sk-secret-value-should-not-leak",
        api_base_url="https://ark.cn-beijing.volces.com/api/plan/v3/",
        timeout=30,
    )

    with patch(
        "aiohttp.ClientSession",
        side_effect=lambda **kwargs: _DummyClientSession(dummy_response, captured_calls, **kwargs),
    ):
        result = asyncio.run(service.test_ai_connection(request))

    assert result.success is True
    assert len(captured_calls) == 1
    assert captured_calls[0]["url"] == "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions"
    assert captured_calls[0]["json"]["model"] == "deepseek-v4.1-flash"


def test_custom_connection_avoids_duplicate_chat_completions():
    captured_calls = []
    dummy_response = _DummyResponse(status=200, json_data={"id": "resp-2"})
    service = AIConfigService(db=MagicMock())
    request = AITestRequest(
        provider=AIProvider.CUSTOM,
        model_name="deepseek-v4.1-flash",
        api_key="sk-secret-value-should-not-leak",
        api_base_url="https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions",
        timeout=30,
    )

    with patch(
        "aiohttp.ClientSession",
        side_effect=lambda **kwargs: _DummyClientSession(dummy_response, captured_calls, **kwargs),
    ):
        result = asyncio.run(service.test_ai_connection(request))

    assert result.success is True
    assert captured_calls[0]["url"] == "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions"


def test_custom_connection_http_404_includes_endpoint_and_error_without_secret():
    captured_calls = []
    dummy_response = _DummyResponse(
        status=404,
        text_data='{"error": {"message": "The requested model or path was Not Found"}}',
    )
    service = AIConfigService(db=MagicMock())
    request = AITestRequest(
        provider=AIProvider.CUSTOM,
        model_name="deepseek-v4.1-flash",
        api_key="sk-secret-value-should-not-leak",
        api_base_url="https://ark.cn-beijing.volces.com/api/plan/v3",
        timeout=30,
    )

    with patch(
        "aiohttp.ClientSession",
        side_effect=lambda **kwargs: _DummyClientSession(dummy_response, captured_calls, **kwargs),
    ):
        result = asyncio.run(service.test_ai_connection(request))

    assert result.success is False
    assert "HTTP 404" in result.message
    assert "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions" in result.message
    assert "Not Found" in result.message
    assert "sk-secret-value-should-not-leak" not in result.message
    assert "sk-secret-value-should-not-leak" not in (result.error_details or "")


def test_custom_connection_empty_base_url_returns_validation_failure():
    service = AIConfigService(db=MagicMock())
    request = AITestRequest(
        provider=AIProvider.CUSTOM,
        model_name="custom-model",
        api_key="sk-secret",
        api_base_url="   ",
        timeout=30,
    )

    result = asyncio.run(service.test_ai_connection(request))

    assert result.success is False
    assert "不能为空" in result.message


def test_update_test_result_reflects_success_status():
    service = AIConfigService(db=MagicMock())
    service.repository = MagicMock()

    fail_resp = AITestResponse(success=False, message="fail", error_details="404")
    service.update_test_result(1, fail_resp)
    fail_kwargs = service.repository.update_test_result.call_args.kwargs
    assert fail_kwargs["is_tested"] is False

    ok_resp = AITestResponse(success=True, message="ok")
    service.update_test_result(1, ok_resp)
    ok_kwargs = service.repository.update_test_result.call_args.kwargs
    assert ok_kwargs["is_tested"] is True
