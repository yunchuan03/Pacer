import asyncio
import json
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.models.ai import AIPlanRequest
from app.models.common import Priority, ProjectType
from app.services.ai_project_service import AIProjectService


def _build_service() -> AIProjectService:
    service = AIProjectService.__new__(AIProjectService)
    service.system_prompt_override = ""
    return service


def test_parse_plan_data_normalizes_string_lists():
    service = _build_service()
    payload = {
        "project": {
            "name": "MySQL 学习计划",
            "description": "desc",
            "start_date": "2026-05-06",
            "end_date": "2026-06-06",
            "priority": "high",
            "total_estimated_hours": 24,
            "success_metrics": "能够独立完成业务数据库设计，熟练掌握增删改查",
        },
        "tasks": [
            {
                "title": "任务一",
                "description": "desc",
                "estimated_hours": 4,
                "order": 1,
                "dependencies": [],
                "learning_resources": "MySQL官方入门文档、菜鸟教程MySQL入门板块",
            }
        ],
        "learning_path_explanation": "说明",
    }

    result = service._parse_plan_data(json.dumps(payload, ensure_ascii=False))

    assert result.project.success_metrics == [
        "能够独立完成业务数据库设计",
        "熟练掌握增删改查",
    ]
    assert result.tasks[0].learning_resources == [
        "MySQL官方入门文档",
        "菜鸟教程MySQL入门板块",
    ]


def test_parse_plan_data_normalizes_string_dependencies():
    service = _build_service()
    payload = {
        "project": {
            "name": "测试计划",
            "description": "desc",
            "start_date": "2026-05-06",
            "end_date": "2026-06-06",
            "priority": "medium",
            "total_estimated_hours": 10,
            "success_metrics": [],
        },
        "tasks": [
            {
                "title": "任务一",
                "description": "desc",
                "estimated_hours": 3,
                "order": 1,
                "dependencies": "2、3，4",
                "learning_resources": [],
            }
        ],
        "learning_path_explanation": None,
    }

    result = service._parse_plan_data(json.dumps(payload, ensure_ascii=False))

    assert result.tasks[0].dependencies == [2, 3, 4]


def test_parse_plan_data_limits_task_count_and_reindexes_dependencies():
    service = _build_service()
    today = date.today()
    request = AIPlanRequest(
        user_id=1,
        goal="完成一门大型课程",
        end_date=today + timedelta(days=2),
        priority=Priority.HIGH,
        project_type=ProjectType.LEARNING,
    )
    payload = {
        "project": {
            "name": "大型学习计划",
            "description": "desc",
            "start_date": "2026-05-06",
            "end_date": "2026-05-08",
            "priority": "high",
            "total_estimated_hours": 99,
            "success_metrics": [],
        },
        "tasks": [
            {"title": "任务一", "description": "d1", "estimated_hours": 4, "order": 1, "dependencies": [], "learning_resources": []},
            {"title": "任务二", "description": "d2", "estimated_hours": 3, "order": 2, "dependencies": [1], "learning_resources": []},
            {"title": "任务三", "description": "d3", "estimated_hours": 5, "order": 3, "dependencies": [2], "learning_resources": []},
            {"title": "任务四", "description": "d4", "estimated_hours": 2, "order": 4, "dependencies": [3], "learning_resources": []},
            {"title": "任务五", "description": "d5", "estimated_hours": 2, "order": 5, "dependencies": [4], "learning_resources": []},
            {"title": "任务六", "description": "d6", "estimated_hours": 1, "order": 6, "dependencies": [5], "learning_resources": []},
            {"title": "任务七", "description": "d7", "estimated_hours": 1, "order": 7, "dependencies": [6], "learning_resources": []},
        ],
        "learning_path_explanation": "原始说明",
    }

    result = service._parse_plan_data(json.dumps(payload, ensure_ascii=False), request=request)

    assert len(result.tasks) == 4
    assert [task.order for task in result.tasks] == [1, 2, 3, 4]
    assert result.tasks[-1].dependencies == [3]
    assert result.project.total_estimated_hours == 14
    assert len(result.phases) == 1
    assert result.phases[0].is_expanded is True
    assert "首阶段前 4 个可执行任务" in result.learning_path_explanation


def test_get_user_prompt_includes_task_limit_guidance():
    service = _build_service()
    request = AIPlanRequest(
        user_id=1,
        goal="准备长期项目",
        end_date=date(2026, 5, 20),
        priority=Priority.MEDIUM,
        project_type=ProjectType.WORK,
    )

    prompt = service.get_user_prompt(request)

    assert "任务数量控制在" in prompt
    assert "1.5 到 4.0 小时之间" in prompt
    assert "phases" in prompt


def test_parse_plan_data_adds_long_horizon_and_overload_warnings():
    service = _build_service()
    today = date.today()
    request = AIPlanRequest(
        user_id=1,
        goal="做一个跨度很长的大项目",
        end_date=today + timedelta(days=180),
        priority=Priority.HIGH,
        project_type=ProjectType.WORK,
        daily_hours=1,
    )
    payload = {
        "project": {
            "name": "长期项目",
            "description": "desc",
            "start_date": today.isoformat(),
            "end_date": (today + timedelta(days=180)).isoformat(),
            "priority": "high",
            "total_estimated_hours": 999,
            "success_metrics": [],
        },
        "tasks": [
            {"title": "任务一", "description": "d1", "estimated_hours": 35, "order": 1, "dependencies": [], "learning_resources": []},
            {"title": "任务二", "description": "d2", "estimated_hours": 22, "order": 2, "dependencies": [1], "learning_resources": []},
            {"title": "任务三", "description": "d3", "estimated_hours": 20, "order": 3, "dependencies": [2], "learning_resources": []},
        ],
        "learning_path_explanation": "",
    }

    result = service._parse_plan_data(json.dumps(payload, ensure_ascii=False), request=request)
    warning_codes = {warning["code"] for warning in result.warnings}

    assert result.project.end_date == today + timedelta(days=60)
    assert "long_horizon" in warning_codes
    assert "phase_limited" in warning_codes
    assert "capacity_overload" in warning_codes
    assert "task_granularity_adjusted" in warning_codes
    assert all(task.estimated_hours <= 6.0 for task in result.tasks)
    assert "一键展开下一阶段" in result.learning_path_explanation


def test_parse_plan_data_supports_rolling_wave_phases_and_splits_coarse_tasks():
    service = _build_service()
    today = date.today()
    request = AIPlanRequest(
        user_id=1,
        goal="从零搭建全栈应用",
        end_date=today + timedelta(days=30),
        priority=Priority.HIGH,
        project_type=ProjectType.WORK,
        daily_hours=2,
    )
    payload = {
        "project": {
            "name": "全栈应用",
            "description": "desc",
            "start_date": today.isoformat(),
            "end_date": (today + timedelta(days=30)).isoformat(),
            "priority": "high",
            "total_estimated_hours": 50,
            "success_metrics": ["完成 MVP 上线"],
        },
        "phases": [
            {
                "order": 1,
                "title": "阶段一：核心原型",
                "description": "完成基础骨架",
                "deliverable": "可运行的 API 与首页",
                "estimated_hours": 14,
                "is_expanded": True,
            },
            {
                "order": 2,
                "title": "阶段二：核心功能",
                "description": "补齐业务流",
                "deliverable": "完整功能闭环",
                "estimated_hours": 20,
                "is_expanded": False,
            },
            {
                "order": 3,
                "title": "阶段三：测试与发布",
                "description": "联调部署",
                "deliverable": "生产可用版本",
                "estimated_hours": 12,
                "is_expanded": False,
            },
        ],
        "tasks": [
            {
                "phase_order": 1,
                "title": "搭建全套认证与数据库",
                "description": "超长任务会被自动拆分",
                "estimated_hours": 14,
                "order": 1,
                "dependencies": [],
                "learning_resources": [],
            },
            {
                "phase_order": 1,
                "title": "编写接口联调验证",
                "description": "常规任务",
                "estimated_hours": 3,
                "order": 2,
                "dependencies": [1],
                "learning_resources": [],
            },
        ],
    }

    result = service._parse_plan_data(json.dumps(payload, ensure_ascii=False), request=request)

    assert len(result.phases) == 3
    assert result.phases[0].is_expanded is True
    assert result.phases[1].is_expanded is False
    assert result.phases[2].is_expanded is False
    assert len(result.tasks) == 5
    assert all(task.estimated_hours <= 6.0 for task in result.tasks)
    assert result.tasks[-1].dependencies == [4]
    assert result.phases[0].estimated_hours == 17.0
    assert result.project.total_estimated_hours == 49.0


def test_compact_additional_context_truncates_oversized_input():
    service = _build_service()
    long_text = "需求细节" * 800
    compacted = service._compact_additional_context(long_text, max_chars=200)
    assert len(compacted) <= 200
    assert compacted.endswith("…")
    assert service._compact_additional_context("  ") == "无"


def test_call_openai_api_retries_when_reasoning_exhausts_max_tokens():
    service = _build_service()
    service.api_base_url = "https://custom.example.com/v1"
    service.model_name = "reasoning-model"
    service.temperature = 0.7
    service.max_tokens = 8000

    empty_length_resp = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="length",
                message=SimpleNamespace(content="", reasoning_content="x" * 5000),
            )
        ],
        usage=SimpleNamespace(
            completion_tokens_details=SimpleNamespace(reasoning_tokens=8000)
        ),
    )
    ok_resp = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(content='{"project": {}, "phases": [], "tasks": []}'),
            )
        ],
        usage=SimpleNamespace(completion_tokens_details=SimpleNamespace(reasoning_tokens=0)),
    )

    calls = []

    def fake_create(**kwargs):
        calls.append(kwargs)
        return empty_length_resp if len(calls) == 1 else ok_resp

    service.client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=MagicMock(side_effect=fake_create)))
    )

    result = asyncio.run(service._call_openai_api("请规划学习任务"))

    assert result == '{"project": {}, "phases": [], "tasks": []}'
    assert len(calls) == 2
    assert calls[1]["extra_body"] == {"thinking": {"type": "disabled"}}


def test_call_openai_api_ark_falls_back_when_thinking_param_rejected():
    service = _build_service()
    service.api_base_url = "https://ark.cn-beijing.volces.com/api/plan/v3"
    service.model_name = "doubao-seed-2.0-lite"
    service.temperature = 0.7
    service.max_tokens = 4000

    ok_resp = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(content='{"ok": true}'),
            )
        ],
        usage=None,
    )

    calls = []

    def fake_create(**kwargs):
        calls.append(kwargs)
        if "extra_body" in kwargs:
            raise Exception("unsupported parameter: thinking")
        return ok_resp

    service.client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=MagicMock(side_effect=fake_create)))
    )

    result = asyncio.run(service._call_openai_api("请规划工作任务"))

    assert result == '{"ok": true}'
    assert len(calls) == 2
    assert calls[0]["extra_body"] == {"thinking": {"type": "disabled"}}
    assert "extra_body" not in calls[1]


def test_call_openai_api_raises_diagnostic_error_when_retry_still_empty():
    service = _build_service()
    service.api_base_url = "https://ark.cn-beijing.volces.com/api/plan/v3"
    service.model_name = "deepseek-v4.1-flash"
    service.temperature = 0.7
    service.max_tokens = 8000

    empty_resp = SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason="length",
                message=SimpleNamespace(content="   ", reasoning_content="thinking..."),
            )
        ],
        usage=SimpleNamespace(
            completion_tokens_details=SimpleNamespace(reasoning_tokens=8000)
        ),
    )

    service.client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=MagicMock(return_value=empty_resp)))
    )

    with pytest.raises(Exception) as exc_info:
        asyncio.run(service._call_openai_api("超复杂目标"))

    msg = str(exc_info.value)
    assert "finish_reason=length" in msg
    assert "reasoning_tokens=8000" in msg
    assert "max_tokens=16000" in msg
