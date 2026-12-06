from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Optional, Dict, Any
from datetime import datetime
from enum import Enum

class AIProvider(str, Enum):
    """AI提供商枚举"""
    OPENAI = "openai"
    ANTHROPIC = "anthropic"
    GOOGLE = "google"
    AZURE_OPENAI = "azure_openai"
    CUSTOM = "custom"

class AIConfigBase(BaseModel):
    """AI配置基础模型"""
    provider: AIProvider = Field(..., description="AI提供商")
    model_name: str = Field(..., description="AI模型名称")
    api_key: str = Field(..., description="API密钥")
    api_base_url: Optional[str] = Field(None, description="自定义API基础URL")
    max_tokens: Optional[int] = Field(4000, description="最大token数")
    temperature: Optional[float] = Field(0.7, description="温度参数")
    timeout: Optional[int] = Field(30, description="请求超时时间(秒)")
    extra_params: Optional[Dict[str, Any]] = Field(default_factory=dict, description="额外参数")

    model_config = ConfigDict(protected_namespaces=())

    @field_validator('temperature')
    @classmethod
    def validate_temperature(cls, v):
        if v is not None and (v < 0 or v > 2):
            raise ValueError('温度参数必须在0-2之间')
        return v

    @field_validator('max_tokens')
    @classmethod
    def validate_max_tokens(cls, v):
        if v is not None and v <= 0:
            raise ValueError('最大token数必须大于0')
        return v

class AIConfig(AIConfigBase):
    """AI配置完整模型"""
    id: Optional[int] = Field(None, description="配置ID")
    user_id: int = Field(..., description="用户ID")
    is_active: bool = Field(True, description="是否激活")
    is_tested: bool = Field(False, description="是否已测试连通性")
    last_test_time: Optional[datetime] = Field(None, description="最后测试时间")
    test_result: Optional[str] = Field(None, description="测试结果")
    created_at: Optional[datetime] = Field(None, description="创建时间")
    updated_at: Optional[datetime] = Field(None, description="更新时间")

    model_config = ConfigDict(from_attributes=True)

class AIConfigCreate(AIConfigBase):
    """创建AI配置模型"""
    user_id: int = Field(..., description="用户ID")

class AIConfigUpdate(BaseModel):
    """更新AI配置模型"""
    provider: Optional[AIProvider] = None
    model_name: Optional[str] = None
    api_key: Optional[str] = None
    api_base_url: Optional[str] = None
    max_tokens: Optional[int] = None
    temperature: Optional[float] = None
    timeout: Optional[int] = None
    extra_params: Optional[Dict[str, Any]] = None
    is_active: Optional[bool] = None

    model_config = ConfigDict(protected_namespaces=())

class AITestRequest(BaseModel):
    """AI连通性测试请求"""
    provider: AIProvider = Field(..., description="AI提供商")
    model_name: str = Field(..., description="AI模型名称")
    api_key: str = Field(..., description="API密钥")
    api_base_url: Optional[str] = Field(None, description="自定义API基础URL")
    timeout: Optional[int] = Field(30, description="请求超时时间(秒)")
    extra_params: Optional[Dict[str, Any]] = Field(default_factory=dict, description="额外参数")

    model_config = ConfigDict(protected_namespaces=())

class AITestResponse(BaseModel):
    """AI连通性测试响应"""
    success: bool = Field(..., description="测试是否成功")
    message: str = Field(..., description="测试结果消息")
    response_time: Optional[float] = Field(None, description="响应时间(秒)")
    model_info: Optional[Dict[str, Any]] = Field(None, description="模型信息")
    error_details: Optional[str] = Field(None, description="错误详情")
    
    model_config = ConfigDict(protected_namespaces=())

class AIProviderInfo(BaseModel):
    """AI提供商信息"""
    provider: AIProvider = Field(..., description="提供商")
    name: str = Field(..., description="提供商名称")
    description: str = Field(..., description="提供商描述")
    default_models: list[str] = Field(..., description="默认模型列表")
    api_base_url: Optional[str] = Field(None, description="默认API基础URL")
    documentation_url: Optional[str] = Field(None, description="文档链接")
