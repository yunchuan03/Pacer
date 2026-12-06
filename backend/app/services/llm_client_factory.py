import threading
from typing import Dict, Optional, Tuple

from openai import OpenAI

_CHAT_COMPLETIONS_SUFFIX = "/chat/completions"
_CLIENT_CACHE_LOCK = threading.Lock()
_CLIENT_CACHE: Dict[Tuple[str, str, int], OpenAI] = {}


def normalize_openai_base_url(api_base_url: Optional[str]) -> str:
    """规范化 OpenAI 兼容 Base URL，剥离多余斜杠与 /chat/completions 后缀。"""
    cleaned = (api_base_url or "").strip().rstrip("/")
    if not cleaned:
        return ""
    if cleaned.lower().endswith(_CHAT_COMPLETIONS_SUFFIX):
        cleaned = cleaned[: -len(_CHAT_COMPLETIONS_SUFFIX)].rstrip("/")
    return cleaned


def resolve_chat_completions_url(api_base_url: Optional[str]) -> str:
    """解析用于直接 POST 的 chat completions 完整地址。"""
    cleaned = (api_base_url or "").strip().rstrip("/")
    if not cleaned:
        raise ValueError("自定义 API 地址不能为空")
    if cleaned.lower().endswith(_CHAT_COMPLETIONS_SUFFIX):
        return cleaned
    return f"{cleaned}{_CHAT_COMPLETIONS_SUFFIX}"


def get_shared_openai_client(api_key: str, base_url: str, timeout: int) -> OpenAI:
    """按连接配置缓存并复用进程级 OpenAI 客户端，避免每次请求重复初始化证书与连接池。"""
    normalized_base_url = normalize_openai_base_url(base_url) or base_url.strip()
    cache_key = (api_key, normalized_base_url, int(timeout))
    with _CLIENT_CACHE_LOCK:
        client = _CLIENT_CACHE.get(cache_key)
        if client is None:
            client = OpenAI(
                api_key=api_key,
                base_url=normalized_base_url,
                timeout=timeout,
            )
            _CLIENT_CACHE[cache_key] = client
        return client
