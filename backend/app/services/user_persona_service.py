"""用户长期画像（Codex 式无感记忆）服务。

设计公理（MIT 独立公理）：
- 与 user_preferences_v2 完全解耦，独立表、独立服务、独立路由；
- 所有读取路径安全降级（查询异常返回空串/空画像，绝不抛 500）；
- 静默写入只做温和补全/融合，永不覆盖用户已有内容。
"""

import json
import logging
import uuid
from datetime import datetime
from typing import Any, Dict, List, Tuple, Union

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.db.models.user_persona_db import UserPersonaDB
from app.models.user_persona import (
    PersonaMemoryEntry,
    UserPersonaDistillRequest,
    UserPersonaDistillResponse,
    UserPersonaMergePatch,
    UserPersonaResponse,
    UserPersonaUpdate,
)
from app.services.llm_client_factory import get_shared_openai_client
from app.services.llm_config_resolver import resolve_llm_config

logger = logging.getLogger(__name__)

# ==================== 容量与截断常量 ====================
MAX_TEXT_DIM_CHARS = 400          # 字符串维度上限
MAX_CUSTOM_NOTES_CHARS = 800      # 自由备注上限
MAX_LIST_ITEMS = 12               # 列表维度上限
MAX_LIST_ITEM_CHARS = 120         # 列表单项上限
MAX_MEMORY_ENTRIES = 24           # 记忆条目上限（保留最近）
MAX_FACT_CHARS = 160              # 单条事实上限
DEFAULT_PROMPT_MAX_CHARS = 900    # 注入提示词默认预算

PROMPT_BLOCK_TITLE = "【用户长期画像（仅作个性化决策参考，若与当前明确要求冲突，以当前要求为准）】"

_STRING_DIMS = (
    ("identity_and_skills", "身份与技能", MAX_TEXT_DIM_CHARS),
    ("execution_style", "执行风格", MAX_TEXT_DIM_CHARS),
    ("rhythm_and_energy", "节奏与精力", MAX_TEXT_DIM_CHARS),
    ("custom_notes", "备注", MAX_CUSTOM_NOTES_CHARS),
)
_LIST_DIMS = (
    ("long_term_constraints", "长期约束"),
    ("decision_preferences", "决策偏好"),
)

_DISTILL_SYSTEM_PROMPT = """你是一个「长期记忆」提炼器（类似 Codex 的无感记忆）。请从给定的一轮对话中，提取跨项目、跨任务都稳定成立的用户事实、偏好或长期约束。

严格规则：
1. 不必划分固定维度，每条记忆用一句简短、自然、独立的话写清即可（例如：「后端工程师，常用 Python」「工作日晚上 10 点后不排任务」「喜欢把大任务拆成 2 小时以内的小步推进」）。
2. 明确忽略：一次性琐事、临时情绪、单个任务的偶发细节、具体截止日期、与用户长期偏好无关的信息。
3. 宁可漏提，不可错提。若没有任何值得长期记住的信息，返回 {"should_update": false}。
4. 只输出一个严格 JSON 对象，不要输出解释文字或 Markdown 代码块：
{
  "should_update": true,
  "new_facts": ["简洁一句话长期事实1", "简洁一句话长期事实2"]
}
5. 每条不超过 80 字，单次最多 5 条。"""


# ==================== 纯工具函数 ====================

def _clean_text(value: Any, max_chars: int) -> str:
    """清洗字符串：非字符串归空、压缩空白、超长截断。"""
    if not isinstance(value, str):
        return ""
    cleaned = " ".join(value.split()).strip()
    if len(cleaned) > max_chars:
        cleaned = cleaned[:max_chars].rstrip()
    return cleaned


def _norm_key(value: str) -> str:
    """规范化去重键：压缩空白 + 小写。"""
    return " ".join(str(value).split()).lower()


def _dedupe_list(items: Any, max_items: int = MAX_LIST_ITEMS,
                 max_item_chars: int = MAX_LIST_ITEM_CHARS) -> List[str]:
    """清洗 + 按规范化小写去重 + 截断的字符串列表。"""
    if not isinstance(items, (list, tuple)):
        return []
    seen: set = set()
    result: List[str] = []
    for item in items:
        cleaned = _clean_text(item, max_item_chars)
        if not cleaned:
            continue
        key = _norm_key(cleaned)
        if key in seen:
            continue
        seen.add(key)
        result.append(cleaned)
        if len(result) >= max_items:
            break
    return result


def _merge_text(existing: str, incoming: str, max_chars: int = MAX_TEXT_DIM_CHARS) -> str:
    """温和融合字符串维度：空值不覆盖；已包含则跳过；否则分号拼接并截断。"""
    existing = _clean_text(existing, max_chars)
    incoming = _clean_text(incoming, max_chars)
    if not incoming:
        return existing
    if not existing:
        return incoming
    if _norm_key(incoming) in _norm_key(existing):
        return existing
    merged = f"{existing}；{incoming}"
    if len(merged) > max_chars:
        merged = merged[:max_chars].rstrip()
    return merged


def _merge_lists(existing: Any, incoming: Any, max_items: int = MAX_LIST_ITEMS) -> List[str]:
    """去重合并列表维度：旧项在前、新项在后，上限截断。"""
    merged = _dedupe_list(existing, max_items=max_items)
    seen = {_norm_key(item) for item in merged}
    for item in _dedupe_list(incoming, max_items=max_items):
        key = _norm_key(item)
        if key in seen:
            continue
        seen.add(key)
        merged.append(item)
        if len(merged) >= max_items:
            break
    return merged[:max_items]


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _sanitize_entries(raw_entries: Any, source_default: str = "manual") -> List[Dict[str, str]]:
    """清洗记忆条目：字段兜底、事实去重（规范化小写），保留最近 MAX_MEMORY_ENTRIES 条。"""
    if not isinstance(raw_entries, (list, tuple)):
        return []
    seen: set = set()
    entries: List[Dict[str, str]] = []
    for raw in raw_entries:
        if isinstance(raw, PersonaMemoryEntry):
            raw = raw.model_dump()
        if isinstance(raw, str):
            raw = {"fact": raw}
        if not isinstance(raw, dict):
            continue
        fact = _clean_text(raw.get("fact"), MAX_FACT_CHARS)
        if not fact:
            continue
        key = _norm_key(fact)
        if key in seen:
            continue
        seen.add(key)
        entries.append({
            "id": _clean_text(raw.get("id"), 64) or uuid.uuid4().hex,
            "fact": fact,
            "category": _clean_text(raw.get("category"), 32) or "general",
            "source": _clean_text(raw.get("source"), 32) or source_default,
            "updated_at": _clean_text(raw.get("updated_at"), 40) or _now_iso(),
        })
    return entries[-MAX_MEMORY_ENTRIES:]


def _persona_has_content(persona: Any) -> bool:
    """画像是否存在任何可注入内容。"""
    if persona is None:
        return False
    for attr, _, _ in _STRING_DIMS:
        if _clean_text(getattr(persona, attr, ""), 10**6):
            return True
    for attr, _ in _LIST_DIMS:
        if _dedupe_list(getattr(persona, attr, None), max_items=MAX_LIST_ITEMS):
            return True
    entries = getattr(persona, "memory_entries", None)
    if isinstance(entries, (list, tuple)):
        for entry in entries:
            fact = entry.get("fact") if isinstance(entry, dict) else getattr(entry, "fact", None)
            if _clean_text(fact, MAX_FACT_CHARS):
                return True
    return False


def format_persona_prompt_block(persona: Any, max_chars: int = DEFAULT_PROMPT_MAX_CHARS) -> str:
    """把画像格式化为注入 AI 的精简中文上下文块（纯函数）。

    - persona 为空 / memory_enabled=False / 全空内容 → 返回 ""；
    - 输出总字符数严格不超过 max_chars（含标题）。
    """
    if persona is None or max_chars <= 0:
        return ""
    if not getattr(persona, "memory_enabled", False):
        return ""
    if not _persona_has_content(persona):
        return ""
    if max_chars <= len(PROMPT_BLOCK_TITLE):
        return PROMPT_BLOCK_TITLE[:max_chars]

    lines: List[str] = [PROMPT_BLOCK_TITLE]

    # 优先输出自由画像文档（Codex MEMORY 风格）与已记住的事实
    custom_notes = _clean_text(getattr(persona, "custom_notes", ""), MAX_CUSTOM_NOTES_CHARS)
    if custom_notes:
        lines.append(custom_notes)

    entries = getattr(persona, "memory_entries", None)
    facts: List[str] = []
    if isinstance(entries, (list, tuple)):
        for entry in entries:
            fact = entry.get("fact") if isinstance(entry, dict) else getattr(entry, "fact", None)
            fact = _clean_text(fact, MAX_FACT_CHARS)
            if fact:
                facts.append(fact)
    if facts:
        # 预算紧张时优先保留最近的事实
        lines.append("已记住的偏好：" + "；".join(reversed(facts[-8:])))

    # 兼容历史结构化维度数据（如有）
    for attr, label, limit in _STRING_DIMS:
        if attr == "custom_notes":
            continue
        text = _clean_text(getattr(persona, attr, ""), limit)
        if text:
            lines.append(f"{label}：{text}")
    for attr, label in _LIST_DIMS:
        items = _dedupe_list(getattr(persona, attr, None))
        if items:
            lines.append(f"{label}：{'；'.join(items)}")

    block = "\n".join(lines)
    if len(block) <= max_chars:
        return block

    # 逐行装填：预算不足的行截断后收尾，保证严格 <= max_chars
    budget = max_chars
    kept: List[str] = []
    for i, line in enumerate(lines):
        sep = 1 if i > 0 else 0
        remaining = budget - sep
        if remaining <= 0:
            break
        if len(line) <= remaining:
            kept.append(line)
            budget -= len(line) + sep
        else:
            if remaining >= 2:
                kept.append(line[: remaining - 1].rstrip() + "…")
            break
    return "\n".join(kept)


def _strip_json_fence(content: str) -> str:
    """剥离 LLM 可能输出的 Markdown 代码块围栏。"""
    text = (content or "").strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        if text.rstrip().endswith("```"):
            text = text.rstrip()[:-3]
    return text.strip()


# ==================== 服务 ====================

class UserPersonaService:
    """用户长期画像服务：读取安全降级、手动全量编辑、静默温和合并、LLM 无感提炼。"""

    def __init__(self, db: Session):
        self.db = db

    # ---------- 基础读写 ----------

    def get_or_create_persona(self, user_id: int) -> UserPersonaDB:
        """幂等获取或创建画像行（并发创建冲突时回退到已有行）。"""
        persona = (
            self.db.query(UserPersonaDB)
            .filter(UserPersonaDB.user_id == user_id)
            .first()
        )
        if persona is not None:
            return persona
        persona = UserPersonaDB(user_id=user_id)
        self.db.add(persona)
        try:
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            persona = (
                self.db.query(UserPersonaDB)
                .filter(UserPersonaDB.user_id == user_id)
                .first()
            )
            if persona is None:
                raise
        self.db.refresh(persona)
        return persona

    def to_response(self, persona: UserPersonaDB) -> UserPersonaResponse:
        """DB 行 → API 响应，附带实际注入的提示词预览。"""
        entries = _sanitize_entries(persona.memory_entries or [], source_default="conversation")
        return UserPersonaResponse(
            id=persona.id,
            user_id=persona.user_id,
            memory_enabled=bool(persona.memory_enabled),
            identity_and_skills=persona.identity_and_skills or "",
            execution_style=persona.execution_style or "",
            rhythm_and_energy=persona.rhythm_and_energy or "",
            long_term_constraints=_dedupe_list(persona.long_term_constraints),
            decision_preferences=_dedupe_list(persona.decision_preferences),
            custom_notes=persona.custom_notes or "",
            memory_entries=[PersonaMemoryEntry(**entry) for entry in entries],
            created_at=persona.created_at,
            updated_at=persona.updated_at,
            prompt_preview=format_persona_prompt_block(persona),
        )

    def get_prompt_block(self, user_id: int, max_chars: int = DEFAULT_PROMPT_MAX_CHARS) -> str:
        """供其他服务注入系统提示词；任何查询异常安全降级返回 ""。"""
        try:
            persona = (
                self.db.query(UserPersonaDB)
                .filter(UserPersonaDB.user_id == user_id)
                .first()
            )
            return format_persona_prompt_block(persona, max_chars=max_chars)
        except Exception:
            logger.warning("读取用户画像失败，安全降级为空画像块 user_id=%s", user_id, exc_info=True)
            return ""

    def _commit_persona(self, persona: UserPersonaDB) -> UserPersonaDB:
        """提交并确保 JSON 列变更被 ORM 感知（跨 SQLite / PG 兼容）。"""
        flag_modified(persona, "long_term_constraints")
        flag_modified(persona, "decision_preferences")
        flag_modified(persona, "memory_entries")
        # onupdate 仅在有列变更时触发；显式刷新保证时间戳更新
        persona.updated_at = datetime.now()
        self.db.commit()
        self.db.refresh(persona)
        return persona

    # ---------- 手动编辑 ----------

    def update_persona(self, user_id: int, payload: UserPersonaUpdate) -> UserPersonaDB:
        """前端手动局部/全量修改：清洗字符串、去重列表、保留最近 24 条记忆。"""
        persona = self.get_or_create_persona(user_id)
        data = payload.model_dump(exclude_unset=True)

        if "memory_enabled" in data and data["memory_enabled"] is not None:
            persona.memory_enabled = bool(data["memory_enabled"])
        for attr, _, limit in _STRING_DIMS:
            if attr in data and data[attr] is not None:
                setattr(persona, attr, _clean_text(data[attr], limit))
        for attr, _ in _LIST_DIMS:
            if attr in data and data[attr] is not None:
                setattr(persona, attr, _dedupe_list(data[attr]))
        if "memory_entries" in data and data["memory_entries"] is not None:
            persona.memory_entries = _sanitize_entries(data["memory_entries"], source_default="manual")
        return self._commit_persona(persona)

    def clear_persona(self, user_id: int) -> UserPersonaDB:
        """清空全部画像内容与记忆条目，保留 memory_enabled 设置。"""
        persona = self.get_or_create_persona(user_id)
        persona.identity_and_skills = ""
        persona.execution_style = ""
        persona.rhythm_and_energy = ""
        persona.long_term_constraints = []
        persona.decision_preferences = []
        persona.custom_notes = ""
        persona.memory_entries = []
        return self._commit_persona(persona)

    # ---------- 静默增量合并 ----------

    def merge_persona_patch(
        self, user_id: int, patch: UserPersonaMergePatch
    ) -> Tuple[UserPersonaDB, List[str]]:
        """温和补全/融合画像；memory_enabled=False 时直接跳过写入。

        返回 (persona, 新增事实文本列表)。
        """
        persona = self.get_or_create_persona(user_id)
        if not persona.memory_enabled:
            return persona, []

        source = _clean_text(patch.source, 32) or "conversation"
        changed = False

        for attr, _, limit in _STRING_DIMS:
            incoming = getattr(patch, attr, None)
            if incoming is None:
                continue
            merged = _merge_text(getattr(persona, attr, "") or "", incoming, max_chars=limit)
            if merged != (getattr(persona, attr, "") or ""):
                setattr(persona, attr, merged)
                changed = True

        for attr, _ in _LIST_DIMS:
            incoming = getattr(patch, attr, None)
            if not incoming:
                continue
            merged = _merge_lists(getattr(persona, attr, None) or [], incoming)
            if merged != list(getattr(persona, attr, None) or []):
                setattr(persona, attr, merged)
                changed = True

        added_facts = self._append_new_facts(persona, patch.new_facts, source)
        if added_facts:
            changed = True

        if changed:
            persona = self._commit_persona(persona)
        return persona, added_facts

    def _append_new_facts(
        self, persona: UserPersonaDB, new_facts: Any, source: str
    ) -> List[str]:
        """按规范化小写去重追加事实，保留最近 MAX_MEMORY_ENTRIES 条。"""
        if not isinstance(new_facts, (list, tuple)) or not new_facts:
            return []
        entries = _sanitize_entries(persona.memory_entries or [], source_default=source)
        seen = {_norm_key(entry["fact"]) for entry in entries}
        added: List[str] = []
        now = _now_iso()
        for raw in new_facts:
            if isinstance(raw, str):
                raw = {"fact": raw}
            if not isinstance(raw, dict):
                continue
            fact = _clean_text(raw.get("fact"), MAX_FACT_CHARS)
            if not fact:
                continue
            key = _norm_key(fact)
            if key in seen:
                continue
            seen.add(key)
            entries.append({
                "id": uuid.uuid4().hex,
                "fact": fact,
                "category": _clean_text(raw.get("category"), 32) or "general",
                "source": _clean_text(raw.get("source"), 32) or source,
                "updated_at": now,
            })
            added.append(fact)
        if added:
            persona.memory_entries = entries[-MAX_MEMORY_ENTRIES:]
        return added

    # ---------- LLM 无感提炼 ----------

    def distill_from_conversation(
        self, user_id: int, request: UserPersonaDistillRequest
    ) -> UserPersonaDistillResponse:
        """从一轮对话中静默提炼长期特征；任何异常安全降级 updated=False。"""
        persona = self.get_or_create_persona(user_id)

        def _no_update() -> UserPersonaDistillResponse:
            return UserPersonaDistillResponse(
                updated=False, added_facts=[], persona=self.to_response(persona)
            )

        user_message = (request.user_message or "").strip()
        if not persona.memory_enabled or len(user_message) < 4:
            return _no_update()

        try:
            resolved = resolve_llm_config(self.db, user_id=user_id)
        except Exception:
            logger.warning("解析 LLM 配置失败，跳过画像提炼 user_id=%s", user_id, exc_info=True)
            return _no_update()
        if not (resolved.api_key or "").strip():
            return _no_update()

        try:
            client = get_shared_openai_client(
                api_key=resolved.api_key,
                base_url=resolved.api_base_url,
                timeout=resolved.timeout,
            )
            dialogue = f"场景：{request.scene}\n用户：{user_message[:2000]}"
            if request.assistant_message:
                dialogue += f"\n助手：{request.assistant_message.strip()[:2000]}"
            completion = client.chat.completions.create(
                model=resolved.model_name,
                messages=[
                    {"role": "system", "content": _DISTILL_SYSTEM_PROMPT},
                    {"role": "user", "content": dialogue},
                ],
                temperature=0.1,
                max_tokens=500,
            )
            raw_content = completion.choices[0].message.content or ""
            parsed = json.loads(_strip_json_fence(raw_content))
        except Exception:
            logger.warning("画像提炼 LLM 调用/解析失败，安全降级 user_id=%s", user_id, exc_info=True)
            return _no_update()

        if not isinstance(parsed, dict) or not parsed.get("should_update"):
            return _no_update()

        try:
            patch = self._build_patch_from_llm(parsed, source=request.scene or "conversation")
            persona, added_facts = self.merge_persona_patch(user_id, patch)
            updated = bool(added_facts) or self._patch_changed_dimensions(patch)
            return UserPersonaDistillResponse(
                updated=updated,
                added_facts=added_facts,
                persona=self.to_response(persona),
            )
        except Exception:
            logger.warning("画像静默写入失败，安全降级 user_id=%s", user_id, exc_info=True)
            try:
                self.db.rollback()
            except Exception:
                pass
            persona = self.get_or_create_persona(user_id)
            return _no_update()

    @staticmethod
    def _build_patch_from_llm(parsed: Dict[str, Any], source: str) -> UserPersonaMergePatch:
        """把 LLM 输出裁剪为合法合并补丁（只保留契约字段）。"""
        new_facts: List[Union[Dict[str, Any], str]] = []
        raw_facts = parsed.get("new_facts")
        if isinstance(raw_facts, (list, tuple)):
            for item in raw_facts[:8]:
                if isinstance(item, (str, dict)):
                    new_facts.append(item)
        return UserPersonaMergePatch(
            identity_and_skills=parsed.get("identity_and_skills") if isinstance(parsed.get("identity_and_skills"), str) else None,
            execution_style=parsed.get("execution_style") if isinstance(parsed.get("execution_style"), str) else None,
            rhythm_and_energy=parsed.get("rhythm_and_energy") if isinstance(parsed.get("rhythm_and_energy"), str) else None,
            long_term_constraints=parsed.get("long_term_constraints") if isinstance(parsed.get("long_term_constraints"), list) else None,
            decision_preferences=parsed.get("decision_preferences") if isinstance(parsed.get("decision_preferences"), list) else None,
            custom_notes=parsed.get("custom_notes") if isinstance(parsed.get("custom_notes"), str) else None,
            new_facts=new_facts,
            source=source,
        )

    @staticmethod
    def _patch_changed_dimensions(patch: UserPersonaMergePatch) -> bool:
        """补丁是否携带了任何非空维度（用于 updated 标记的保守判定）。"""
        for attr, _, _ in _STRING_DIMS:
            if _clean_text(getattr(patch, attr, None), 10**6):
                return True
        for attr, _ in _LIST_DIMS:
            if _dedupe_list(getattr(patch, attr, None)):
                return True
        return False