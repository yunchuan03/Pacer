import asyncio
import json
import logging
import math
from datetime import date, timedelta
from typing import Optional, List

import pydantic
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from .inspiration_tools import complete_with_inspiration_tools
from .llm_client_factory import get_shared_openai_client, normalize_openai_base_url
from ..models import (
    AIPlanFeedbackRequest,
    AIPlanRequest,
    AIPlanResponse,
    AIPlanWarning,
    AIPhaseInfo,
    AIProjectInfo,
    AITaskInfo,
    AITaskDependency,
    Priority,
)

DEFAULT_MIN_PLAN_TASKS = 3
DEFAULT_MAX_PLAN_TASKS = 15
DEFAULT_TASKS_PER_AVAILABLE_DAY = 2
DEFAULT_MIN_TASK_HOURS = 1.0
DEFAULT_TARGET_MIN_TASK_HOURS = 1.5
DEFAULT_TARGET_MAX_TASK_HOURS = 4.0
DEFAULT_HARD_MAX_TASK_HOURS = 6.0
DEFAULT_AUTO_SPLIT_CHUNK_HOURS = 3.5
DEFAULT_MIN_PHASES = 2
DEFAULT_MAX_PHASES = 6
DEFAULT_MAX_PLAN_HORIZON_DAYS = 60
DEFAULT_MAX_REASONABLE_PLAN_DAYS = 120
DEFAULT_OVERLOAD_WARNING_RATIO = 1.15
DEFAULT_MAX_ADDITIONAL_CONTEXT_CHARS = 2000

logger = logging.getLogger(__name__)


class AIPhaseData(BaseModel):
    order: int
    title: str
    description: Optional[str] = None
    deliverable: Optional[str] = None
    estimated_hours: float
    is_expanded: bool = False


class AITaskData(BaseModel):
    title: str
    description: str
    estimated_hours: float
    order: int
    phase_order: int = 1
    dependencies: List[int] = Field(default_factory=list, description="此任务开始前必须完成的其他任务 order 列表")
    learning_resources: List[str] = Field(default_factory=list, description="推荐学习资源列表")


class AIProjectData(BaseModel):
    name: str
    description: str
    start_date: date
    end_date: date
    priority: Priority
    total_estimated_hours: float
    success_metrics: List[str]


class AIPlanData(BaseModel):
    project: AIProjectData
    phases: List[AIPhaseData] = Field(default_factory=list, description="项目阶段路标")
    tasks: List[AITaskData]
    learning_path_explanation: Optional[str] = Field(default=None, description="学习路径说明")
    warnings: List[dict] = Field(default_factory=list, description="规划警告")


class AIProjectService:
    """
    AI服务类，负责与 OpenAI 兼容接口交互并生成智能任务规划。
    默认适配火山引擎 Ark Coding API。
    """

    _inspiration_bind = None
    _inspiration_user_id = None

    def __init__(
        self,
        user_api_key: Optional[str] = None,
        api_base_url: Optional[str] = None,
        model_name: Optional[str] = None,
        system_prompt: Optional[str] = None,
        timeout: Optional[int] = None,
        temperature: Optional[float] = None,
        max_tokens: Optional[int] = None,
    ):
        self.api_key = (user_api_key or settings.openai_api_key or "").strip()
        if not self.api_key:
            raise ValueError("OpenAI API Key不能为空。请设置 AITASK_OPENAI_API_KEY")

        raw_base_url = (api_base_url or settings.openai_api_base_url).strip()
        self.api_base_url = normalize_openai_base_url(raw_base_url) or raw_base_url
        self.model_name = (model_name or settings.openai_model).strip()
        self.system_prompt_override = (system_prompt or "").strip()
        self.timeout = timeout or settings.ai_request_timeout
        self.temperature = settings.openai_temperature if temperature is None else temperature
        self.max_tokens = settings.openai_max_tokens if max_tokens is None else max_tokens
        self._client = None

    def bind_inspiration_tools(self, db: Session, user_id: int) -> None:
        self._inspiration_bind = db.get_bind()
        self._inspiration_user_id = user_id

    @property
    def client(self):
        if self._client is None:
            self._client = get_shared_openai_client(
                api_key=self.api_key,
                base_url=self.api_base_url,
                timeout=self.timeout,
            )
        return self._client

    @client.setter
    def client(self, value) -> None:
        self._client = value

    def get_system_prompt(self) -> str:
        if self.system_prompt_override:
            return self.system_prompt_override
        return """
你是一个顶级的项目管理和学习理论AI。你的任务采用「四层滚动波规划（Project -> Phase -> Task -> Subtask）」把用户目标拆解成结构化、可执行的项目计划。

输出规则（非常重要）：
1) 严格输出单一 JSON 对象，不能包含解释文本或 Markdown。
2) JSON 结构必须符合 `AIPlanData`：
   - project: {name, description, start_date, end_date, priority, total_estimated_hours, success_metrics}
   - phases: [{order, title, description, deliverable, estimated_hours, is_expanded}]
   - tasks: [{phase_order, title, description, estimated_hours, order, dependencies, learning_resources}]
   - learning_path_explanation: string | null
3) 滚动波原则：将项目拆成 2~6 个宏观阶段（phases）；仅展开第 1 阶段（phase_order=1, is_expanded=true）为可执行的细粒度任务，第 2~N 阶段保留大纲（is_expanded=false）。
4) 严格控制单条 task 工时在 1.5 ~ 4.0 小时之间（绝不超过 6.0 小时），禁止把宏观阶段写成十几个小时的粗任务。
5) tasks[].dependencies 里填入依赖任务的 order 编号。
6) 所有输出内容使用简体中文。
"""

    def get_user_prompt(self, request: AIPlanRequest) -> str:
        today = date.today()
        effective_end_date = self._get_effective_plan_end_date(request, today=today)
        available_days = max((effective_end_date - today).days, 1)
        task_limit = self._get_plan_task_limit(request, today=today)
        daily_hours = float(request.daily_hours or 2.0)
        long_horizon_note = ""
        if effective_end_date != request.end_date:
            long_horizon_note = (
                f"注意：用户原始截止日期为 {request.end_date}，跨度较长。"
                f"本次规划时间窗口为 {today} 到 {effective_end_date}（前 60 天阶段）。"
            )
        return f"""
请采用「阶段路标 + 首阶段细化任务」的滚动波规划方式，为以下目标生成结构化项目计划：

- 核心目标: {request.goal}
- 项目类型: {request.project_type.value}
- 开始日期: {today}
- 规划截止日期: {effective_end_date}（约 {available_days} 天，日均投入约 {daily_hours:g} 小时）
- 用户原始截止日期: {request.end_date}
- 优先级: {request.priority.value}
- 当前水平: {request.current_level or '未指定'}
- 学习风格: {request.preferred_learning_style or '未指定'}
- 详细要求: {self._compact_additional_context(request.additional_context)}

规划要求：
1) 输出符合 `AIPlanData` 的单一 JSON，priority 仅允许: {[p.value for p in Priority]}。
2) 在 `phases` 中划分 {DEFAULT_MIN_PHASES} 到 {DEFAULT_MAX_PHASES} 个逻辑递进的阶段路标（每阶段需给出明确 `deliverable` 交付物与 `estimated_hours`），各阶段工时之和应与整体投入匹配。
3) 仅把第 1 阶段（`phase_order = 1`，`is_expanded = true`）展开为具体可执行的 `tasks`；第 2~N 阶段（`is_expanded = false`）暂不输出任务细节，待用户推进时再展开。
4) 首阶段任务数量控制在 {task_limit} 个以内；**每条 task 的 `estimated_hours` 必须控制在 {DEFAULT_TARGET_MIN_TASK_HOURS:.1f} 到 {DEFAULT_TARGET_MAX_TASK_HOURS:.1f} 小时之间（绝不超过 {DEFAULT_HARD_MAX_TASK_HOURS:.0f} 小时）**，代表 1~2 次专注就能闭环的动作。
{long_horizon_note}
"""

    def get_feedback_prompt(self, request: AIPlanFeedbackRequest) -> str:
        original_request = request.original_request
        current_plan = request.current_plan.model_dump(mode="json")
        today = date.today()
        effective_end_date = self._get_effective_plan_end_date(original_request, today=today)
        available_days = max((effective_end_date - today).days, 1)
        task_limit = self._get_plan_task_limit(original_request, today=today)
        long_horizon_note = ""
        if effective_end_date != original_request.end_date:
            long_horizon_note = (
                f"注意：用户原始截止日期为 {original_request.end_date}，跨度较长。"
                f"本次修订仍然只覆盖 {today} 到 {effective_end_date} 的前 60 天窗口。"
            )

        return f"""
你已经为用户生成过一版四层滚动波项目计划，现在请根据用户反馈，在保留整体目标不变的前提下修订这份计划。

原始需求：
- 核心目标: {original_request.goal}
- 项目类型: {original_request.project_type.value}
- 开始日期: {today}
- 规划截止日期: {effective_end_date}（约 {available_days} 天）
- 用户原始截止日期: {original_request.end_date}
- 优先级: {original_request.priority.value}
- 当前水平: {original_request.current_level or '未指定'}
- 学习风格: {original_request.preferred_learning_style or '未指定'}
- 详细要求: {self._compact_additional_context(original_request.additional_context)}

当前计划（JSON）：
{current_plan}

用户反馈：
{request.feedback}

修订要求：
1) 结合反馈调整 project、phases、tasks、task dependencies 和 learning_path_explanation。
2) 维持阶段路标（phases）与首阶段细化任务的滚动波结构；第 2~N 阶段继续保持待展开大纲（is_expanded=false）。
3) 必须保持输出为单一 JSON 对象，且符合 `AIPlanData`。
4) 所有输出内容使用简体中文，不要解释你做了什么。
5) 首阶段任务数量控制在 {task_limit} 个以内；每条 task 的 `estimated_hours` 控制在 {DEFAULT_TARGET_MIN_TASK_HOURS:.1f} 到 {DEFAULT_TARGET_MAX_TASK_HOURS:.1f} 小时之间（绝不超过 {DEFAULT_HARD_MAX_TASK_HOURS:.0f} 小时）。
{long_horizon_note}
"""

    async def generate_plan_with_ai(self, request: AIPlanRequest) -> AIPlanData:
        try:
            user_prompt = self.get_user_prompt(request)
            content = await self._call_openai_api(user_prompt)
            cleaned_text = self._cleanup_json_string(content)
            return self._parse_plan_data(cleaned_text, request=request)
        except pydantic.ValidationError as validation_error:
            details = validation_error.json() if hasattr(validation_error, "json") else str(validation_error)
            raise Exception(f"AI规划生成失败 (Pydantic模型验证): {details}")
        except ValueError as parse_error:
            raise Exception(f"AI规划生成失败 (JSON解析): {parse_error}")
        except Exception as error:
            raise Exception(f"AI规划生成失败: {error}")

    async def revise_plan_with_feedback(self, request: AIPlanFeedbackRequest) -> AIPlanData:
        try:
            user_prompt = self.get_feedback_prompt(request)
            content = await self._call_openai_api(user_prompt)
            cleaned_text = self._cleanup_json_string(content)
            return self._parse_plan_data(cleaned_text, request=request.original_request)
        except pydantic.ValidationError as validation_error:
            details = validation_error.json() if hasattr(validation_error, "json") else str(validation_error)
            raise Exception(f"AI反馈修订失败 (Pydantic模型验证): {details}")
        except ValueError as parse_error:
            raise Exception(f"AI反馈修订失败 (JSON解析): {parse_error}")
        except Exception as error:
            raise Exception(f"AI反馈修订失败: {error}")

    def _cleanup_json_string(self, text: str) -> str:
        text = text.strip()
        if text.startswith("```json"):
            text = text[7:]
        if text.endswith("```"):
            text = text[:-3]
        return text.strip()

    def _parse_plan_data(self, cleaned_text: str, request: Optional[AIPlanRequest] = None) -> AIPlanData:
        parsed_payload = json.loads(cleaned_text)
        normalized_payload = self._normalize_plan_payload(parsed_payload, request=request)
        return AIPlanData.model_validate(normalized_payload)

    def _normalize_plan_payload(self, payload: dict, request: Optional[AIPlanRequest] = None) -> dict:
        if not isinstance(payload, dict):
            return payload

        normalized_payload = dict(payload)
        project = normalized_payload.get("project")
        if isinstance(project, dict):
            normalized_project = dict(project)
            normalized_project["success_metrics"] = self._normalize_string_list(
                normalized_project.get("success_metrics")
            )
            if request is not None:
                effective_end_date = self._get_effective_plan_end_date(request)
                normalized_project["start_date"] = normalized_project.get("start_date") or date.today().isoformat()
                normalized_project["end_date"] = effective_end_date.isoformat()
            normalized_payload["project"] = normalized_project

        tasks = normalized_payload.get("tasks")
        raw_phases = normalized_payload.get("phases")
        normalized_phases: list[dict] = []
        if isinstance(raw_phases, list):
            for index, phase in enumerate(raw_phases, start=1):
                if not isinstance(phase, dict):
                    continue
                phase_item = dict(phase)
                try:
                    phase_order = int(phase_item.get("order") or index)
                except (TypeError, ValueError):
                    phase_order = index
                try:
                    phase_hours = float(phase_item.get("estimated_hours") or 0)
                except (TypeError, ValueError):
                    phase_hours = 0.0
                normalized_phases.append(
                    {
                        "order": phase_order,
                        "title": str(phase_item.get("title") or f"第 {index} 阶段").strip(),
                        "description": phase_item.get("description"),
                        "deliverable": phase_item.get("deliverable"),
                        "estimated_hours": round(max(phase_hours, 0.0), 2),
                        "is_expanded": bool(phase_item.get("is_expanded", False)),
                    }
                )

        normalized_phases.sort(key=lambda item: item["order"])
        phase_order_map: dict[int, int] = {}
        for new_order, phase_item in enumerate(normalized_phases, start=1):
            phase_order_map[phase_item["order"]] = new_order
            phase_item["order"] = new_order

        adjusted_coarse_tasks = 0
        if isinstance(tasks, list):
            normalized_tasks = []
            task_limit = self._get_plan_task_limit(request) if request else None
            tasks_to_keep = tasks[:task_limit] if task_limit else tasks
            should_reindex_orders = request is not None
            order_mapping: dict[int, int] = {}

            for index, task in enumerate(tasks_to_keep, start=1):
                if not isinstance(task, dict):
                    normalized_tasks.append(task)
                    continue

                normalized_task = dict(task)
                original_order = normalized_task.get("order", index)
                try:
                    original_order_int = int(original_order)
                except (TypeError, ValueError):
                    original_order_int = index
                order_mapping[original_order_int] = index
                normalized_task["learning_resources"] = self._normalize_string_list(
                    normalized_task.get("learning_resources")
                )
                normalized_task["dependencies"] = self._normalize_int_list(normalized_task.get("dependencies"))
                raw_phase_order = normalized_task.get("phase_order", 1)
                try:
                    parsed_phase_order = int(raw_phase_order or 1)
                except (TypeError, ValueError):
                    parsed_phase_order = 1
                if phase_order_map:
                    normalized_task["phase_order"] = phase_order_map.get(parsed_phase_order, 1)
                else:
                    normalized_task["phase_order"] = 1
                if should_reindex_orders:
                    normalized_task["order"] = index
                normalized_tasks.append(normalized_task)

            if should_reindex_orders:
                for task in normalized_tasks:
                    if not isinstance(task, dict):
                        continue
                    task["dependencies"] = [
                        order_mapping[dependency]
                        for dependency in task.get("dependencies", [])
                        if dependency in order_mapping
                    ]

            normalized_tasks, adjusted_coarse_tasks = self._enforce_task_granularity(normalized_tasks)

            if not normalized_phases:
                total_task_hours = round(
                    sum(float(t.get("estimated_hours") or 0) for t in normalized_tasks if isinstance(t, dict)),
                    2,
                )
                project_name = (
                    normalized_payload.get("project", {}).get("name")
                    if isinstance(normalized_payload.get("project"), dict)
                    else None
                )
                normalized_phases = [
                    {
                        "order": 1,
                        "title": "阶段一：核心推进",
                        "description": f"围绕「{project_name or '当前目标'}」执行的首阶段任务清单",
                        "deliverable": "完成首阶段核心任务并验证关键产出",
                        "estimated_hours": total_task_hours,
                        "is_expanded": bool(normalized_tasks),
                    }
                ]

            expanded_orders = {
                int(t.get("phase_order", 1))
                for t in normalized_tasks
                if isinstance(t, dict)
            }
            for phase_item in normalized_phases:
                phase_order = phase_item["order"]
                phase_tasks = [
                    t
                    for t in normalized_tasks
                    if isinstance(t, dict) and int(t.get("phase_order", 1)) == phase_order
                ]
                if phase_tasks:
                    phase_item["is_expanded"] = True
                    phase_item["estimated_hours"] = round(
                        sum(float(t.get("estimated_hours") or 0) for t in phase_tasks),
                        2,
                    )
                elif phase_order not in expanded_orders:
                    phase_item["is_expanded"] = False

            normalized_payload["phases"] = normalized_phases
            normalized_payload["tasks"] = normalized_tasks
            if task_limit and len(tasks) > task_limit:
                normalized_payload["learning_path_explanation"] = self._append_scope_note(
                    normalized_payload.get("learning_path_explanation"),
                    f"原始规划任务数过多，系统已收敛为首阶段前 {task_limit} 个可执行任务，其余内容请在后续阶段按需展开。",
                )
            normalized_payload["project"] = self._sync_project_total_hours(
                normalized_payload.get("project"),
                normalized_phases,
                normalized_tasks,
            )

        if request is not None:
            normalized_payload["warnings"] = self._build_plan_warnings(
                request=request,
                project=normalized_payload.get("project"),
                phases=normalized_payload.get("phases", []),
                tasks=normalized_payload.get("tasks", []),
                adjusted_coarse_tasks=adjusted_coarse_tasks,
            )
            if normalized_payload["warnings"]:
                normalized_payload["learning_path_explanation"] = self._append_scope_note(
                    normalized_payload.get("learning_path_explanation"),
                    "请优先完成当前阶段任务；完成后可一键展开下一阶段。",
                )

        return normalized_payload

    def _enforce_task_granularity(self, tasks: list[dict]) -> tuple[list[dict], int]:
        """将超过硬上限（6小时）的粗任务自动拆分为 2.5~4 小时的可调度工作包并重排依赖。"""
        if not tasks:
            return [], 0

        split_groups: list[list[dict]] = []
        old_to_new_orders: dict[int, list[int]] = {}
        adjusted_count = 0

        for idx, task in enumerate(tasks, start=1):
            if not isinstance(task, dict):
                continue
            orig_order = int(task.get("order") or idx)
            try:
                hours = float(task.get("estimated_hours") or 0)
            except (TypeError, ValueError):
                hours = 2.0
            hours = max(hours, DEFAULT_MIN_TASK_HOURS)

            if hours <= DEFAULT_HARD_MAX_TASK_HOURS:
                item = dict(task)
                item["estimated_hours"] = round(hours, 2)
                item["_orig_order"] = orig_order
                item["_internal_dep"] = None
                split_groups.append([item])
            else:
                adjusted_count += 1
                chunk_count = max(2, int(math.ceil(hours / DEFAULT_AUTO_SPLIT_CHUNK_HOURS)))
                base_hours = round(hours / chunk_count, 2)
                remainder = round(hours - base_hours * (chunk_count - 1), 2)
                sub_items: list[dict] = []
                for step_idx in range(1, chunk_count + 1):
                    chunk_hours = remainder if step_idx == chunk_count else base_hours
                    chunk_hours = max(DEFAULT_MIN_TASK_HOURS, min(DEFAULT_HARD_MAX_TASK_HOURS, round(chunk_hours, 2)))
                    sub_item = dict(task)
                    sub_item["title"] = f"{task.get('title', '任务')}（第 {step_idx}/{chunk_count} 步）"
                    sub_item["estimated_hours"] = chunk_hours
                    sub_item["_orig_order"] = orig_order
                    sub_item["_step_idx"] = step_idx
                    sub_item["_is_first_step"] = step_idx == 1
                    sub_items.append(sub_item)
                split_groups.append(sub_items)

        if adjusted_count == 0:
            return tasks, 0

        flattened: list[dict] = []
        next_order = 1
        for group in split_groups:
            group_orders: list[int] = []
            orig_order = group[0]["_orig_order"]
            for item in group:
                item["_new_order"] = next_order
                group_orders.append(next_order)
                flattened.append(item)
                next_order += 1
            old_to_new_orders[orig_order] = group_orders

        final_tasks: list[dict] = []
        for item in flattened:
            is_first_step = item.pop("_is_first_step", True)
            step_idx = item.pop("_step_idx", 1)
            item.pop("_orig_order", None)
            item.pop("_internal_dep", None)
            new_order = item.pop("_new_order")

            new_deps: list[int] = []
            if is_first_step:
                for old_dep in item.get("dependencies", []):
                    mapped = old_to_new_orders.get(old_dep)
                    if mapped:
                        new_deps.append(mapped[-1])
                    else:
                        new_deps.append(old_dep)
            elif step_idx > 1:
                new_deps.append(new_order - 1)

            item["order"] = new_order
            item["dependencies"] = list(dict.fromkeys(new_deps))
            final_tasks.append(item)

        return final_tasks, adjusted_count

    async def expand_phase_tasks_with_ai(
        self,
        *,
        project_name: str,
        project_description: str,
        project_type: str,
        all_phases: list[dict],
        target_phase: dict,
        existing_tasks: list[dict],
        additional_context: Optional[str] = None,
        daily_hours: Optional[float] = None,
    ) -> List[AITaskData]:
        """针对指定未展开阶段生成 1.5~4 小时的可执行任务列表。"""
        phase_hours = float(target_phase.get("estimated_hours") or 8.0)
        suggested_count = max(2, min(10, int(round(max(phase_hours, 4.0) / 3.0))))
        prompt = f"""
你是一个资深项目管理 AI。用户正在推进一个分阶段项目，现在需要把指定阶段细化为可执行的任务清单。

项目信息：
- 项目名称：{project_name}
- 项目类型：{project_type}
- 项目说明：{project_description or '无'}
- 日均可用时间：{daily_hours or 2.0} 小时

全部阶段大纲：
{json.dumps(all_phases, ensure_ascii=False)}

本次需要细化的目标阶段：
{json.dumps(target_phase, ensure_ascii=False)}

项目中已有任务（含当前状态，请避免重复并衔接前期进展）：
{json.dumps([{'title': t.get('title'), 'phase_id': t.get('phase_id'), 'status': t.get('status')} for t in existing_tasks], ensure_ascii=False)}

额外要求：{additional_context or '无'}

输出规则：
1) 严格输出单一 JSON 对象：{{"tasks": [{{title, description, estimated_hours, order, dependencies, learning_resources}}]}}，不要输出 Markdown 或解释文字。
2) 围绕目标阶段生成约 {suggested_count} 个清晰、可落地的任务（1 <= 数量 <= 12）。
3) **每条任务的 `estimated_hours` 必须控制在 {DEFAULT_TARGET_MIN_TASK_HOURS:.1f} ~ {DEFAULT_TARGET_MAX_TASK_HOURS:.1f} 小时之间（绝不超过 {DEFAULT_HARD_MAX_TASK_HOURS:.0f} 小时）**，总工时接近该阶段预算（约 {phase_hours:g} 小时）。
4) `order` 从 1 开始连续递增，`dependencies` 填写前置任务的 `order`。
5) 全部使用简体中文。
"""
        content = await self._call_openai_api(prompt)
        cleaned_text = self._cleanup_json_string(content)
        parsed = json.loads(cleaned_text)
        raw_tasks = parsed.get("tasks") if isinstance(parsed, dict) else parsed
        if not isinstance(raw_tasks, list) or not raw_tasks:
            raise ValueError("AI 未返回有效的阶段任务列表")

        normalized_tasks: list[dict] = []
        target_order = int(target_phase.get("order") or 1)
        for index, task in enumerate(raw_tasks[:12], start=1):
            if not isinstance(task, dict):
                continue
            item = dict(task)
            item["order"] = index
            item["phase_order"] = target_order
            item["learning_resources"] = self._normalize_string_list(item.get("learning_resources"))
            item["dependencies"] = self._normalize_int_list(item.get("dependencies"))
            normalized_tasks.append(item)

        refined_tasks, _ = self._enforce_task_granularity(normalized_tasks)
        return [AITaskData.model_validate(item) for item in refined_tasks]

    async def generate_next_phase_with_ai(
        self,
        *,
        project_name: str,
        project_description: str,
        project_type: str,
        all_phases: list[dict],
        existing_tasks: list[dict],
        next_order: int,
        additional_context: Optional[str] = None,
        daily_hours: Optional[float] = None,
        auto_expand: bool = True,
    ) -> tuple[AIPhaseData, list[AITaskData]]:
        """基于项目目标与前序阶段/任务完成情况，滚动规划并追加下一个新阶段。"""
        daily_budget = float(daily_hours or 2.0)
        prompt = f"""
请作为滚动波规划专家，基于项目目标和已完成的前序进展，为该项目规划「阶段 {next_order}」（下一个推进阶段）。

项目背景：
- 项目名称：{project_name}
- 项目类型：{project_type}
- 项目描述：{project_description or '无'}
- 日均预计投入：{daily_budget:g} 小时

已有阶段路标：
{json.dumps(all_phases, ensure_ascii=False)}

已有任务与完成状态：
{json.dumps([{'title': t.get('title'), 'status': t.get('status'), 'phase_id': t.get('phase_id')} for t in existing_tasks], ensure_ascii=False)}

用户本轮复盘 / 下一阶段方向要求：{self._compact_additional_context(additional_context)}

输出规则：
1) 严格输出单一 JSON 对象：
   {{"phase": {{"order": {next_order}, "title": "...", "description": "...", "deliverable": "...", "estimated_hours": 12}}, "tasks": [{{"title": "...", "description": "...", "estimated_hours": 2.5, "order": 1, "dependencies": [], "learning_resources": []}}]}}
   不要输出 Markdown 或额外解释文字。
2) 新阶段必须紧承前序进展、聚焦下一个明确里程碑，给出清晰可验收的 `deliverable`（交付物）。
3) {'请同时生成 3~8 个可落地的本阶段任务，`estimated_hours` 控制在 1.5 ~ 4.0 小时之间（绝不超过 6.0 小时），且 `phase.estimated_hours` 约等于任务工时之和。' if auto_expand else '本次仅输出阶段大纲，`tasks` 返回空数组 []，并合理估算 `phase.estimated_hours`。'}
4) 全部使用简体中文，避免与已有任务重复。
"""
        content = await self._call_openai_api(prompt)
        cleaned_text = self._cleanup_json_string(content)
        parsed = json.loads(cleaned_text)
        if not isinstance(parsed, dict) or not isinstance(parsed.get("phase"), dict):
            raise ValueError("AI 未返回有效的下一阶段结构")

        raw_phase = dict(parsed["phase"])
        raw_phase["order"] = next_order
        raw_phase["title"] = str(raw_phase.get("title") or f"阶段 {next_order}").strip() or f"阶段 {next_order}"
        try:
            raw_phase["estimated_hours"] = round(max(float(raw_phase.get("estimated_hours") or 0), 0.0), 2)
        except (TypeError, ValueError):
            raw_phase["estimated_hours"] = 0.0
        raw_phase["is_expanded"] = bool(auto_expand)

        ai_tasks: list[AITaskData] = []
        if auto_expand:
            raw_tasks = parsed.get("tasks")
            if not isinstance(raw_tasks, list) or not raw_tasks:
                raise ValueError("AI 未返回下一阶段的可执行任务列表")
            normalized_tasks: list[dict] = []
            for index, task in enumerate(raw_tasks[:12], start=1):
                if not isinstance(task, dict):
                    continue
                item = dict(task)
                item["order"] = index
                item["phase_order"] = next_order
                item["learning_resources"] = self._normalize_string_list(item.get("learning_resources"))
                item["dependencies"] = self._normalize_int_list(item.get("dependencies"))
                normalized_tasks.append(item)
            refined_tasks, _ = self._enforce_task_granularity(normalized_tasks)
            ai_tasks = [AITaskData.model_validate(item) for item in refined_tasks]
            if ai_tasks and raw_phase["estimated_hours"] <= 0:
                raw_phase["estimated_hours"] = round(sum(t.estimated_hours for t in ai_tasks), 2)

        return AIPhaseData.model_validate(raw_phase), ai_tasks

    def _get_plan_task_limit(self, request: Optional[AIPlanRequest], today: Optional[date] = None) -> int:
        if request is None:
            return DEFAULT_MAX_PLAN_TASKS
        current_day = today or date.today()
        effective_end_date = self._get_effective_plan_end_date(request, today=current_day)
        available_days = max((effective_end_date - current_day).days, 1)
        return max(
            DEFAULT_MIN_PLAN_TASKS,
            min(DEFAULT_MAX_PLAN_TASKS, available_days * DEFAULT_TASKS_PER_AVAILABLE_DAY),
        )

    def _get_effective_plan_end_date(self, request: AIPlanRequest, today: Optional[date] = None) -> date:
        current_day = today or date.today()
        capped_end_date = current_day + timedelta(days=DEFAULT_MAX_PLAN_HORIZON_DAYS)
        return min(request.end_date, capped_end_date)

    def _append_scope_note(self, original_text: Optional[str], note: str) -> str:
        base_text = (original_text or "").strip()
        if not base_text:
            return note
        if note in base_text:
            return base_text
        return f"{base_text}\n\n{note}"

    def _build_plan_warnings(
        self,
        request: AIPlanRequest,
        project: Optional[dict],
        phases: list[dict],
        tasks: list[dict],
        adjusted_coarse_tasks: int = 0,
    ) -> list[dict]:
        warnings: list[dict] = []
        today = date.today()
        total_days = max((request.end_date - today).days, 1)
        effective_end_date = self._get_effective_plan_end_date(request, today=today)
        effective_days = max((effective_end_date - today).days, 1)
        total_hours = 0.0
        source_items = phases if phases else tasks
        for item in source_items:
            if not isinstance(item, dict):
                continue
            try:
                total_hours += float(item.get("estimated_hours", 0) or 0)
            except (TypeError, ValueError):
                continue

        available_daily_hours = float(request.daily_hours or 0)
        effective_capacity_hours = max(effective_days * max(available_daily_hours, 0), 0)

        if adjusted_coarse_tasks > 0:
            warnings.append(
                {
                    "code": "task_granularity_adjusted",
                    "title": "已自动细化超长任务",
                    "message": f"检测到 {adjusted_coarse_tasks} 个超过 {DEFAULT_HARD_MAX_TASK_HOURS:g} 小时的粗粒度任务，系统已自动拆分为更易排程的连续步骤。",
                }
            )

        if total_days > DEFAULT_MAX_REASONABLE_PLAN_DAYS:
            warnings.append(
                {
                    "code": "long_horizon",
                    "title": "项目跨度过长",
                    "message": (
                        f"你设定的目标跨度约为 {total_days} 天。系统已规划阶段路标并细化前 {effective_days} 天的首阶段任务，"
                        "建议先完成当前阶段，再继续展开后续阶段。"
                    ),
                }
            )

        if effective_end_date != request.end_date and total_days > DEFAULT_MAX_PLAN_HORIZON_DAYS:
            warnings.append(
                {
                    "code": "phase_limited",
                    "title": "采用分阶段滚动波规划",
                    "message": (
                        f"为避免长期规划失真，AI 当前仅展开覆盖近期窗口的首阶段任务（窗口至 {effective_end_date}）。"
                        "后续阶段可在项目详情中一键展开。"
                    ),
                }
            )

        if available_daily_hours > 0 and effective_capacity_hours > 0 and total_hours > effective_capacity_hours * DEFAULT_OVERLOAD_WARNING_RATIO:
            warnings.append(
                {
                    "code": "capacity_overload",
                    "title": "当前计划超出可用容量",
                    "message": (
                        f"按你当前每天约 {available_daily_hours:g} 小时、前 {effective_days} 天计算，"
                        f"阶段容量约为 {round(effective_capacity_hours, 1)} 小时，但规划总工时约为 {round(total_hours, 1)} 小时。"
                        "建议缩小范围、延长时间，或调整阶段目标。"
                    ),
                }
            )

        return warnings

    def _sync_project_total_hours(
        self,
        project: Optional[dict],
        phases: list[dict],
        tasks: list[dict],
    ) -> Optional[dict]:
        if not isinstance(project, dict):
            return project
        normalized_project = dict(project)
        source_items = phases if phases else tasks
        total_hours = 0.0
        for item in source_items:
            if not isinstance(item, dict):
                continue
            try:
                total_hours += float(item.get("estimated_hours", 0) or 0)
            except (TypeError, ValueError):
                continue
        normalized_project["total_estimated_hours"] = round(total_hours, 2)
        return normalized_project

    def _normalize_string_list(self, value) -> list[str]:
        if value is None:
            return []
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        if isinstance(value, str):
            parts = [
                item.strip(" \n\t\r-•")
                for item in value.replace("；", "，").replace("、", "，").split("，")
            ]
            filtered_parts = [item for item in parts if item]
            if filtered_parts:
                return filtered_parts
            stripped = value.strip()
            return [stripped] if stripped else []
        return [str(value).strip()] if str(value).strip() else []

    def _normalize_int_list(self, value) -> list[int]:
        if value is None:
            return []
        if isinstance(value, list):
            normalized = []
            for item in value:
                try:
                    normalized.append(int(item))
                except (TypeError, ValueError):
                    continue
            return normalized
        if isinstance(value, str):
            parts = [
                item.strip()
                for item in value.replace("；", "，").replace("、", "，").split("，")
            ]
            normalized = []
            for item in parts:
                if not item:
                    continue
                try:
                    normalized.append(int(item))
                except ValueError:
                    continue
            return normalized
        try:
            return [int(value)]
        except (TypeError, ValueError):
            return []

    def _compact_additional_context(
        self,
        text: Optional[str],
        max_chars: int = DEFAULT_MAX_ADDITIONAL_CONTEXT_CHARS,
    ) -> str:
        cleaned = (text or "").strip()
        if not cleaned:
            return "无"
        if len(cleaned) <= max_chars:
            return cleaned
        return f"{cleaned[: max(max_chars - 1, 1)].rstrip()}…"

    def _is_volces_ark_endpoint(self) -> bool:
        return "volces.com" in (getattr(self, "api_base_url", "") or "").lower()

    @staticmethod
    def _extract_reasoning_tokens(response, message) -> int:
        usage = getattr(response, "usage", None)
        details = getattr(usage, "completion_tokens_details", None) if usage else None
        reasoning_tokens = getattr(details, "reasoning_tokens", None) if details else None
        if isinstance(reasoning_tokens, int) and reasoning_tokens > 0:
            return reasoning_tokens
        reasoning_content = getattr(message, "reasoning_content", None) if message else None
        if isinstance(reasoning_content, str) and reasoning_content.strip():
            return len(reasoning_content)
        return 0

    async def _create_chat_completion(
        self,
        messages: list[dict],
        extra_body: Optional[dict] = None,
        max_tokens: Optional[int] = None,
    ):
        kwargs = {
            "model": self.model_name,
            "messages": messages,
            "temperature": self.temperature,
            "max_tokens": max_tokens if max_tokens is not None else self.max_tokens,
        }
        if extra_body is not None:
            kwargs["extra_body"] = extra_body
        create = self.client.chat.completions.create
        if self._inspiration_bind is None:
            return await asyncio.to_thread(create, **kwargs)

        def complete():
            with Session(bind=self._inspiration_bind) as db:
                return complete_with_inspiration_tools(create, db, self._inspiration_user_id, **kwargs)

        return await asyncio.to_thread(complete)

    async def _call_openai_api(self, user_prompt: str) -> str:
        messages = [
            {"role": "system", "content": self.get_system_prompt()},
            {"role": "user", "content": user_prompt},
        ]
        disable_thinking_extra = {"thinking": {"type": "disabled"}}
        prefer_disable_thinking = self._is_volces_ark_endpoint()
        tried_disable_thinking = False
        effective_max_tokens = self.max_tokens

        try:
            if prefer_disable_thinking:
                tried_disable_thinking = True
                try:
                    response = await self._create_chat_completion(
                        messages,
                        extra_body=disable_thinking_extra,
                        max_tokens=effective_max_tokens,
                    )
                except Exception as ark_err:
                    status_code = getattr(ark_err, "status_code", None)
                    if status_code in (401, 403):
                        raise
                    logger.warning(
                        "关闭思考模式参数未被当前模型接受，回退标准请求参数: %s",
                        ark_err,
                    )
                    response = await self._create_chat_completion(
                        messages,
                        max_tokens=effective_max_tokens,
                    )
            else:
                response = await self._create_chat_completion(
                    messages,
                    max_tokens=effective_max_tokens,
                )
        except Exception as error:
            raise Exception(f"OpenAI兼容API调用失败: {error}")

        def _inspect_response(resp):
            if not getattr(resp, "choices", None):
                return "", None, 0
            ch = resp.choices[0]
            msg = getattr(ch, "message", None)
            raw_content = getattr(msg, "content", None) if msg else None
            if isinstance(raw_content, list):
                raw_content = "".join(
                    str(part.get("text", "")) if isinstance(part, dict) else str(part)
                    for part in raw_content
                )
            text = raw_content.strip() if isinstance(raw_content, str) else ""
            return text, getattr(ch, "finish_reason", None), self._extract_reasoning_tokens(resp, msg)

        if not getattr(response, "choices", None):
            raise Exception("OpenAI兼容API未返回可用结果")

        content, finish_reason, reasoning_tokens = _inspect_response(response)

        if not content and (finish_reason == "length" or reasoning_tokens > 0):
            logger.warning(
                "OpenAI兼容API首次返回正文为空 (finish_reason=%s, reasoning_tokens=%s, max_tokens=%s)，尝试降级恢复",
                finish_reason,
                reasoning_tokens,
                effective_max_tokens,
            )
            if not tried_disable_thinking:
                tried_disable_thinking = True
                try:
                    retry_resp = await self._create_chat_completion(
                        messages,
                        extra_body=disable_thinking_extra,
                        max_tokens=effective_max_tokens,
                    )
                    content, finish_reason, reasoning_tokens = _inspect_response(retry_resp)
                except Exception as retry_err:
                    logger.warning("尝试关闭思考模式重试失败: %s", retry_err)

            if not content:
                boosted_tokens = max(int(effective_max_tokens or 2048) * 2, 16000)
                effective_max_tokens = boosted_tokens
                try:
                    retry_resp = await self._create_chat_completion(
                        messages,
                        max_tokens=boosted_tokens,
                    )
                    content, finish_reason, reasoning_tokens = _inspect_response(retry_resp)
                except Exception as boost_err:
                    logger.warning("提高 max_tokens=%s 重试失败: %s", boosted_tokens, boost_err)

        if not content:
            if finish_reason == "length" or reasoning_tokens > 0:
                raise Exception(
                    f"OpenAI兼容API返回内容为空（finish_reason={finish_reason}, "
                    f"reasoning_tokens={reasoning_tokens}, max_tokens={effective_max_tokens}）："
                    "模型思考过程耗尽了输出 Token 上限，请精简需求描述或调高最大 Token"
                )
            raise Exception("OpenAI兼容API返回内容为空")

        return content

    def _convert_to_plan_response(self, ai_data: AIPlanData, request: AIPlanRequest) -> AIPlanResponse:
        try:
            ai_project_info = AIProjectInfo(
                name=ai_data.project.name,
                description=ai_data.project.description,
                start_date=ai_data.project.start_date,
                end_date=ai_data.project.end_date,
                priority=ai_data.project.priority.value,
                total_estimated_hours=ai_data.project.total_estimated_hours,
                success_metrics=ai_data.project.success_metrics,
            )

            ai_phases = [
                AIPhaseInfo(
                    order=phase_data.order,
                    title=phase_data.title,
                    description=phase_data.description,
                    deliverable=phase_data.deliverable,
                    estimated_hours=phase_data.estimated_hours,
                    is_expanded=phase_data.is_expanded,
                )
                for phase_data in ai_data.phases
            ]

            ai_tasks = [
                AITaskInfo(
                    title=task_data.title,
                    description=task_data.description,
                    estimated_hours=task_data.estimated_hours,
                    order=task_data.order,
                    phase_order=task_data.phase_order,
                    learning_resources=task_data.learning_resources,
                )
                for task_data in ai_data.tasks
            ]

            total_hours = (
                sum(phase.estimated_hours for phase in ai_phases)
                if ai_phases
                else sum(task.estimated_hours for task in ai_tasks)
            )

            valid_orders = [task.order for task in ai_data.tasks]
            ai_task_dependencies = [
                AITaskDependency(
                    task_id=task_data.order,
                    depends_on_task_id=dep_order,
                    dependency_type="finish_to_start",
                )
                for task_data in ai_data.tasks
                for dep_order in task_data.dependencies
                if dep_order in valid_orders
            ]

            return AIPlanResponse(
                project=ai_project_info,
                phases=ai_phases,
                tasks=ai_tasks,
                task_dependencies=ai_task_dependencies,
                total_estimated_hours=total_hours,
                learning_path_explanation=ai_data.learning_path_explanation or "",
                success_metrics=ai_data.project.success_metrics,
                warnings=[AIPlanWarning.model_validate(item) for item in getattr(ai_data, "warnings", [])],
            )
        except Exception as error:
            raise Exception(f"AI数据向最终响应的转换过程中失败: {error}")
