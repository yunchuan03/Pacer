import asyncio
import time
import json
from typing import List, Optional, Dict, Any
from datetime import datetime
from sqlalchemy.orm import Session

from ..models.ai_config import (
    AIConfig, AIConfigCreate, AIConfigUpdate, 
    AITestRequest, AITestResponse, AIProvider, AIProviderInfo
)
from ..db.repositories.ai_config_repository import AIConfigRepository
from ..config import settings
from .llm_client_factory import normalize_openai_base_url, resolve_chat_completions_url

class AIConfigService:
    """AI配置服务类"""
    
    def __init__(self, db: Session):
        self.db = db
        self.repository = AIConfigRepository(db)

    def get_user_configs(self, user_id: int) -> List[AIConfig]:
        """获取用户的所有AI配置"""
        return self.repository.get_by_user_id(user_id)

    def get_active_config(self, user_id: int) -> Optional[AIConfig]:
        """获取用户的激活AI配置"""
        return self.repository.get_active_config(user_id)

    def create_config(self, config_data: AIConfigCreate) -> AIConfig:
        """创建AI配置"""
        return self.repository.create_config(config_data)

    def update_config(self, config_id: int, config_data: AIConfigUpdate) -> Optional[AIConfig]:
        """更新AI配置"""
        return self.repository.update_config(config_id, config_data)

    def delete_config(self, config_id: int, user_id: int) -> bool:
        """删除AI配置"""
        return self.repository.delete_config(config_id, user_id)

    def set_active_config(self, user_id: int, config_id: int) -> bool:
        """设置激活的AI配置"""
        return self.repository.set_active_config(user_id, config_id)

    async def test_ai_connection(self, test_request: AITestRequest) -> AITestResponse:
        """测试AI连接"""
        start_time = time.time()
        
        try:
            # 根据不同提供商进行测试
            if test_request.provider == AIProvider.OPENAI:
                result = await self._test_openai_connection(test_request)
            elif test_request.provider == AIProvider.ANTHROPIC:
                result = await self._test_anthropic_connection(test_request)
            elif test_request.provider == AIProvider.GOOGLE:
                result = await self._test_google_connection(test_request)
            elif test_request.provider == AIProvider.AZURE_OPENAI:
                result = await self._test_azure_openai_connection(test_request)
            else:
                result = await self._test_custom_connection(test_request)
            
            response_time = time.time() - start_time
            result.response_time = response_time
            
            return result
            
        except Exception as e:
            response_time = time.time() - start_time
            return AITestResponse(
                success=False,
                message=f"连接测试失败: {str(e)}",
                response_time=response_time,
                error_details=str(e)
            )

    async def _test_openai_connection(self, test_request: AITestRequest) -> AITestResponse:
        """测试OpenAI连接"""
        try:
            import openai

            raw_base_url = test_request.api_base_url or settings.openai_api_base_url
            base_url = normalize_openai_base_url(raw_base_url) or raw_base_url

            # 设置API密钥和基础URL
            client = openai.OpenAI(
                api_key=test_request.api_key,
                base_url=base_url,
                timeout=test_request.timeout
            )

            # 发送测试请求
            response = client.chat.completions.create(
                model=test_request.model_name,
                messages=[{"role": "user", "content": "Hello, this is a connection test."}],
                max_tokens=10
            )

            usage_info = None
            if response.usage:
                usage_info = (
                    response.usage.model_dump()
                    if hasattr(response.usage, "model_dump")
                    else response.usage.dict()
                )

            return AITestResponse(
                success=True,
                message="OpenAI连接测试成功",
                model_info={
                    "model": response.model,
                    "usage": usage_info
                }
            )

        except Exception as e:
            return AITestResponse(
                success=False,
                message=f"OpenAI连接测试失败: {str(e)}",
                error_details=str(e)
            )

    async def _test_anthropic_connection(self, test_request: AITestRequest) -> AITestResponse:
        """测试Anthropic连接"""
        try:
            import anthropic
            
            client = anthropic.Anthropic(
                api_key=test_request.api_key,
                base_url=test_request.api_base_url,
                timeout=test_request.timeout
            )
            
            response = client.messages.create(
                model=test_request.model_name,
                max_tokens=10,
                messages=[{"role": "user", "content": "Hello, this is a connection test."}]
            )
            
            return AITestResponse(
                success=True,
                message="Anthropic连接测试成功",
                model_info={
                    "model": response.model,
                    "usage": response.usage.dict() if hasattr(response, 'usage') else None
                }
            )
            
        except Exception as e:
            return AITestResponse(
                success=False,
                message=f"Anthropic连接测试失败: {str(e)}",
                error_details=str(e)
            )

    async def _test_google_connection(self, test_request: AITestRequest) -> AITestResponse:
        """测试Google AI连接"""
        try:
            # 这里可以添加Google AI的测试逻辑
            # 由于Google AI SDK可能不同，这里提供一个通用的HTTP请求示例
            import aiohttp
            
            headers = {
                "Authorization": f"Bearer {test_request.api_key}",
                "Content-Type": "application/json"
            }
            
            data = {
                "model": test_request.model_name,
                "messages": [{"role": "user", "content": "Hello, this is a connection test."}],
                "max_tokens": 10
            }
            
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=test_request.timeout)) as session:
                async with session.post(
                    test_request.api_base_url or "https://generativelanguage.googleapis.com/v1/models",
                    headers=headers,
                    json=data
                ) as response:
                    if response.status == 200:
                        result = await response.json()
                        return AITestResponse(
                            success=True,
                            message="Google AI连接测试成功",
                            model_info=result
                        )
                    else:
                        error_text = await response.text()
                        return AITestResponse(
                            success=False,
                            message=f"Google AI连接测试失败: HTTP {response.status}",
                            error_details=error_text
                        )
                        
        except Exception as e:
            return AITestResponse(
                success=False,
                message=f"Google AI连接测试失败: {str(e)}",
                error_details=str(e)
            )

    async def _test_azure_openai_connection(self, test_request: AITestRequest) -> AITestResponse:
        """测试Azure OpenAI连接"""
        try:
            import openai
            
            client = openai.AzureOpenAI(
                api_key=test_request.api_key,
                azure_endpoint=test_request.api_base_url,
                api_version=test_request.extra_params.get("api_version", "2024-02-01"),
                timeout=test_request.timeout
            )
            
            response = client.chat.completions.create(
                model=test_request.model_name,
                messages=[{"role": "user", "content": "Hello, this is a connection test."}],
                max_tokens=10
            )
            
            return AITestResponse(
                success=True,
                message="Azure OpenAI连接测试成功",
                model_info={
                    "model": response.model,
                    "usage": response.usage.dict() if response.usage else None
                }
            )
            
        except Exception as e:
            return AITestResponse(
                success=False,
                message=f"Azure OpenAI连接测试失败: {str(e)}",
                error_details=str(e)
            )

    @staticmethod
    def _extract_upstream_error(error_text: str) -> str:
        """从上游错误响应体中提取简洁可读的错误摘要（不包含密钥等敏感信息）。"""
        text = (error_text or "").strip()
        if not text:
            return ""
        try:
            payload = json.loads(text)
            if isinstance(payload, dict):
                err = payload.get("error")
                if isinstance(err, dict):
                    msg = err.get("message") or err.get("code")
                    if msg:
                        return str(msg).strip()[:200]
                elif isinstance(err, str) and err.strip():
                    return err.strip()[:200]
                for key in ("message", "detail", "msg"):
                    if payload.get(key):
                        return str(payload[key]).strip()[:200]
        except Exception:
            pass
        return " ".join(text.split())[:200]

    async def _test_custom_connection(self, test_request: AITestRequest) -> AITestResponse:
        """测试自定义API连接（自动补全 OpenAI 兼容 /chat/completions 端点）"""
        try:
            endpoint_url = resolve_chat_completions_url(test_request.api_base_url)
        except ValueError as e:
            return AITestResponse(
                success=False,
                message=f"自定义API连接测试失败: {str(e)}",
                error_details=str(e)
            )

        try:
            import aiohttp

            headers = {
                "Authorization": f"Bearer {test_request.api_key}",
                "Content-Type": "application/json"
            }

            data = {
                "model": test_request.model_name,
                "messages": [{"role": "user", "content": "Hello, this is a connection test."}],
                "max_tokens": 10,
                **(test_request.extra_params or {})
            }

            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=test_request.timeout)) as session:
                async with session.post(
                    endpoint_url,
                    headers=headers,
                    json=data
                ) as response:
                    if response.status == 200:
                        try:
                            result = await response.json()
                        except Exception:
                            raw_text = await response.text()
                            result = {"raw": raw_text[:200]}
                        return AITestResponse(
                            success=True,
                            message="自定义API连接测试成功",
                            model_info=result
                        )

                    error_text = await response.text()
                    detail_summary = self._extract_upstream_error(error_text)
                    message = f"自定义API连接测试失败: HTTP {response.status}（请求地址: {endpoint_url}）"
                    if detail_summary:
                        message = f"{message} - {detail_summary}"
                    return AITestResponse(
                        success=False,
                        message=message,
                        error_details=error_text
                    )

        except Exception as e:
            return AITestResponse(
                success=False,
                message=f"自定义API连接测试失败: {str(e)}",
                error_details=str(e)
            )

    def update_test_result(self, config_id: int, test_response: AITestResponse) -> bool:
        """更新配置的测试结果"""
        return self.repository.update_test_result(
            config_id=config_id,
            is_tested=bool(test_response.success),
            test_result=test_response.model_dump_json(),
            last_test_time=datetime.now()
        )

    def get_provider_info(self) -> List[AIProviderInfo]:
        """获取支持的AI提供商信息"""
        return [
            AIProviderInfo(
                provider=AIProvider.OPENAI,
                name="OpenAI",
                description="OpenAI兼容接口（默认火山引擎 Ark Coding）",
                default_models=[settings.openai_model, "gpt-4o-mini"],
                api_base_url=settings.openai_api_base_url,
                documentation_url="https://platform.openai.com/docs"
            ),
            AIProviderInfo(
                provider=AIProvider.ANTHROPIC,
                name="Anthropic",
                description="Anthropic Claude系列模型",
                default_models=["claude-3-opus-20240229", "claude-3-sonnet-20240229", "claude-3-haiku-20240307"],
                api_base_url="https://api.anthropic.com",
                documentation_url="https://docs.anthropic.com"
            ),
            AIProviderInfo(
                provider=AIProvider.GOOGLE,
                name="Google AI",
                description="Google Gemini系列模型",
                default_models=["gemini-pro", "gemini-pro-vision"],
                api_base_url="https://generativelanguage.googleapis.com/v1",
                documentation_url="https://ai.google.dev/docs"
            ),
            AIProviderInfo(
                provider=AIProvider.AZURE_OPENAI,
                name="Azure OpenAI",
                description="微软Azure OpenAI服务",
                default_models=["gpt-4", "gpt-35-turbo"],
                documentation_url="https://docs.microsoft.com/azure/cognitive-services/openai"
            ),
            AIProviderInfo(
                provider=AIProvider.CUSTOM,
                name="自定义API",
                description="兼容OpenAI格式的自定义API",
                default_models=["custom-model"],
                documentation_url=""
            )
        ]
