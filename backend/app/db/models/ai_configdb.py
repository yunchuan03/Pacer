from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, Float, ForeignKey, JSON
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from .base import Base

class AIConfigDB(Base):
    """AI配置数据库模型"""
    __tablename__ = "ai_configs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    provider = Column(String(50), nullable=False, comment="AI提供商")
    model_name = Column(String(100), nullable=False, comment="AI模型名称")
    api_key = Column(Text, nullable=False, comment="API密钥")
    api_base_url = Column(String(500), nullable=True, comment="自定义API基础URL")
    max_tokens = Column(Integer, default=4000, comment="最大token数")
    temperature = Column(Float, default=0.7, comment="温度参数")
    timeout = Column(Integer, default=30, comment="请求超时时间")
    extra_params = Column(JSON, default=dict, comment="额外参数")
    is_active = Column(Boolean, default=True, comment="是否激活")
    is_tested = Column(Boolean, default=False, comment="是否已测试连通性")
    last_test_time = Column(DateTime, nullable=True, comment="最后测试时间")
    test_result = Column(Text, nullable=True, comment="测试结果")
    created_at = Column(DateTime, server_default=func.now(), comment="创建时间")
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now(), comment="更新时间")

    # 关联用户表
    user = relationship("UserDB", back_populates="ai_configs")

    def __repr__(self):
        return f"<AIConfigDB(id={self.id}, user_id={self.user_id}, provider={self.provider}, model={self.model_name})>"
