"""通用工具函数模块"""
import json
import logging
from typing import List, Optional, Any, Dict
from datetime import datetime, date

logger = logging.getLogger(__name__)

class DataSerializer:
    """数据序列化工具类"""
    
    @staticmethod
    def serialize_list_to_json(data: List[str]) -> str:
        """将字符串列表序列化为JSON字符串"""
        if not data:
            return ""
        return json.dumps(data, ensure_ascii=False)
    
    @staticmethod
    def deserialize_json_to_list(data: Optional[str]) -> List[str]:
        """将JSON字符串反序列化为字符串列表"""
        if not data:
            return []
        
        try:
            result = json.loads(data)
            if isinstance(result, list):
                return [str(item) for item in result]
            else:
                return [str(result)]
        except (json.JSONDecodeError, TypeError):
            # 如果解析失败，尝试按行分割
            return [line.strip() for line in data.split('\n') if line.strip()]
    
    @staticmethod
    def safe_float_conversion(value: Any, default: float = 0.0) -> float:
        """安全的浮点数转换"""
        if value is None:
            return default
        try:
            return float(value)
        except (ValueError, TypeError):
            return default
    
    @staticmethod
    def safe_int_conversion(value: Any, default: int = 0) -> int:
        """安全的整数转换"""
        if value is None:
            return default
        try:
            return int(value)
        except (ValueError, TypeError):
            return default

class DataValidator:
    """数据验证工具类"""
    
    @staticmethod
    def validate_positive_number(value: Optional[float], field_name: str) -> Optional[float]:
        """验证正数"""
        if value is not None and value <= 0:
            raise ValueError(f'{field_name}必须大于0')
        return value
    
    @staticmethod
    def validate_non_empty_string(value: Optional[str], field_name: str) -> Optional[str]:
        """验证非空字符串"""
        if value is not None:
            value = value.strip()
            if not value:
                raise ValueError(f'{field_name}不能为空')
        return value
    
    @staticmethod
    def validate_date_range(start_date: Optional[date], end_date: Optional[date]) -> None:
        """验证日期范围"""
        if start_date is not None and end_date is not None:
            if end_date <= start_date:
                raise ValueError('结束日期必须晚于开始日期')
    
    @staticmethod
    def validate_email_format(email: str) -> str:
        """验证邮箱格式"""
        import re
        email_pattern = r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$'
        if not re.match(email_pattern, email):
            raise ValueError('邮箱格式不正确')
        return email

class ResponseFormatter:
    """响应格式化工具类"""
    
    @staticmethod
    def format_success_response(data: Any, message: str = "操作成功") -> Dict[str, Any]:
        """格式化成功响应"""
        return {
            "success": True,
            "message": message,
            "data": data,
            "timestamp": datetime.now().isoformat()
        }
    
    @staticmethod
    def format_error_response(error: str, code: int = 400) -> Dict[str, Any]:
        """格式化错误响应"""
        return {
            "success": False,
            "error": error,
            "code": code,
            "timestamp": datetime.now().isoformat()
        }
    
    @staticmethod
    def format_validation_error_response(errors: List[str]) -> Dict[str, Any]:
        """格式化验证错误响应"""
        return {
            "success": False,
            "error": "数据验证失败",
            "validation_errors": errors,
            "code": 422,
            "timestamp": datetime.now().isoformat()
        }

class AIResponseProcessor:
    """AI响应处理工具类"""
    
    @staticmethod
    def clean_json_string(json_str: str) -> str:
        """清理AI返回的JSON字符串"""
        # 移除可能的markdown代码块标记
        json_str = json_str.strip()
        if json_str.startswith('```json'):
            json_str = json_str[7:]
        if json_str.startswith('```'):
            json_str = json_str[3:]
        if json_str.endswith('```'):
            json_str = json_str[:-3]
        
        # 移除可能的前后空白字符
        return json_str.strip()
    
    @staticmethod
    def safe_json_parse(json_str: str) -> Optional[Dict[str, Any]]:
        """安全的JSON解析"""
        try:
            cleaned_str = AIResponseProcessor.clean_json_string(json_str)
            return json.loads(cleaned_str)
        except (json.JSONDecodeError, TypeError) as e:
            logger.warning("JSON解析失败: %s", e)
            return None
    
    @staticmethod
    def extract_schedule_string(schedule_data: Any) -> str:
        """从各种格式中提取日程安排字符串"""
        if isinstance(schedule_data, str):
            return schedule_data
        elif isinstance(schedule_data, list):
            if not schedule_data:
                return ""
            
            formatted_items = []
            for item in schedule_data:
                if isinstance(item, dict):
                    time = item.get('time', '')
                    task = item.get('task', item.get('activity', ''))
                    if time and task:
                        formatted_items.append(f"{time}: {task}")
                elif isinstance(item, str):
                    formatted_items.append(item)
            
            return "\n".join(formatted_items)
        elif isinstance(schedule_data, dict):
            # 如果是字典，尝试提取有用信息
            items = []
            for key, value in schedule_data.items():
                items.append(f"{key}: {value}")
            return "\n".join(items)
        else:
            return str(schedule_data) if schedule_data else ""