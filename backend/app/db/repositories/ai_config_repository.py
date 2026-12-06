from typing import List, Optional
from sqlalchemy.orm import Session
from sqlalchemy import and_
from ..models.ai_configdb import AIConfigDB
from ...models.ai_config import AIConfig, AIConfigCreate, AIConfigUpdate
from .base import BaseRepository

class AIConfigRepository(BaseRepository[AIConfigDB, AIConfigCreate, AIConfigUpdate]):
    """AI配置仓储类"""
    
    def __init__(self, db: Session):
        super().__init__(AIConfigDB, db)

    def get_by_user_id(self, user_id: int) -> List[AIConfig]:
        """获取用户的所有AI配置"""
        db_configs = self.db.query(AIConfigDB).filter(AIConfigDB.user_id == user_id).all()
        return [AIConfig.model_validate(config) for config in db_configs]

    def get_active_config(self, user_id: int) -> Optional[AIConfig]:
        """获取用户的激活AI配置"""
        db_config = self.db.query(AIConfigDB).filter(
            and_(AIConfigDB.user_id == user_id, AIConfigDB.is_active == True)
        ).first()
        return AIConfig.model_validate(db_config) if db_config else None

    def create_config(self, config_data: AIConfigCreate) -> AIConfig:
        """创建AI配置"""
        # 如果是第一个配置，自动设为激活状态
        existing_configs = self.get_by_user_id(config_data.user_id)
        is_active = len(existing_configs) == 0
        
        db_config = AIConfigDB(
            user_id=config_data.user_id,
            provider=config_data.provider.value,
            model_name=config_data.model_name,
            api_key=config_data.api_key,
            api_base_url=config_data.api_base_url,
            max_tokens=config_data.max_tokens,
            temperature=config_data.temperature,
            timeout=config_data.timeout,
            extra_params=config_data.extra_params,
            is_active=is_active
        )
        
        self.db.add(db_config)
        self.db.commit()
        self.db.refresh(db_config)
        
        return AIConfig.model_validate(db_config)

    def update_config(self, config_id: int, config_data: AIConfigUpdate) -> Optional[AIConfig]:
        """更新AI配置"""
        db_config = self.db.query(AIConfigDB).filter(AIConfigDB.id == config_id).first()
        if not db_config:
            return None

        update_data = config_data.model_dump(exclude_unset=True)
        
        # 处理枚举类型
        if 'provider' in update_data:
            update_data['provider'] = update_data['provider'].value
            
        for field, value in update_data.items():
            setattr(db_config, field, value)

        self.db.commit()
        self.db.refresh(db_config)
        
        return AIConfig.model_validate(db_config)

    def set_active_config(self, user_id: int, config_id: int) -> bool:
        """设置激活的AI配置"""
        # 先将用户所有配置设为非激活
        self.db.query(AIConfigDB).filter(AIConfigDB.user_id == user_id).update(
            {"is_active": False}
        )
        
        # 设置指定配置为激活
        result = self.db.query(AIConfigDB).filter(
            and_(AIConfigDB.id == config_id, AIConfigDB.user_id == user_id)
        ).update({"is_active": True})
        
        self.db.commit()
        return result > 0

    def update_test_result(self, config_id: int, is_tested: bool, test_result: str, last_test_time) -> bool:
        """更新测试结果"""
        result = self.db.query(AIConfigDB).filter(AIConfigDB.id == config_id).update({
            "is_tested": is_tested,
            "test_result": test_result,
            "last_test_time": last_test_time
        })
        
        self.db.commit()
        return result > 0

    def delete_config(self, config_id: int, user_id: int) -> bool:
        """删除AI配置"""
        result = self.db.query(AIConfigDB).filter(
            and_(AIConfigDB.id == config_id, AIConfigDB.user_id == user_id)
        ).delete()
        
        self.db.commit()
        return result > 0
