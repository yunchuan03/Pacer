"""UserPersonaService 单测：内存 SQLite + Mock LLM，全程无真实网络调用。"""

import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models.base import Base
from app.db.models.userdb import UserDB
from app.db.models.user_persona_db import UserPersonaDB
from app.models.user_persona import (
    PersonaMemoryEntry,
    UserPersonaDistillRequest,
    UserPersonaMergePatch,
    UserPersonaUpdate,
)
from app.services.llm_config_resolver import ResolvedLLMConfig
from app.services.user_persona_service import (
    MAX_LIST_ITEMS,
    MAX_MEMORY_ENTRIES,
    MAX_TEXT_DIM_CHARS,
    PROMPT_BLOCK_TITLE,
    UserPersonaService,
    format_persona_prompt_block,
)

SERVICE_MODULE = "app.services.user_persona_service"


@pytest.fixture()
def db_session():
    """内存 SQLite：仅建 users 与 user_personas 两张表，验证模块独立可运行。"""
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        engine, tables=[UserDB.__table__, UserPersonaDB.__table__]
    )
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = session_factory()
    session.add(UserDB(id=1, username="tester", email="tester@example.com"))
    session.commit()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture()
def service(db_session):
    return UserPersonaService(db_session)


def _resolved_config(api_key: str = "sk-test-key") -> ResolvedLLMConfig:
    return ResolvedLLMConfig(
        provider="openai",
        model_name="test-model",
        api_key=api_key,
        api_base_url="https://example.com/v1",
        timeout=30,
        temperature=0.7,
        max_tokens=2048,
        source="db_active",
    )


def _mock_llm_client(content: str = "", side_effect: Exception = None) -> MagicMock:
    client = MagicMock()
    if side_effect is not None:
        client.chat.completions.create.side_effect = side_effect
    else:
        client.chat.completions.create.return_value = SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
        )
    return client


def _distill_request(message: str = "我是一名后端工程师，长期只在晚上有精力写代码") -> UserPersonaDistillRequest:
    return UserPersonaDistillRequest(user_message=message)


# ==================== get_or_create_persona ====================

def test_get_or_create_persona_idempotent(service, db_session):
    first = service.get_or_create_persona(1)
    assert first.id is not None
    assert first.user_id == 1
    assert first.memory_enabled is True
    assert first.identity_and_skills == ""
    assert first.long_term_constraints == []
    assert first.decision_preferences == []
    assert first.memory_entries == []
    assert first.created_at is not None
    assert first.updated_at is not None

    second = service.get_or_create_persona(1)
    assert second.id == first.id
    assert db_session.query(UserPersonaDB).filter_by(user_id=1).count() == 1


# ==================== update_persona / clear_persona ====================

def test_update_persona_partial_update_and_entry_edit(service):
    service.update_persona(
        1,
        UserPersonaUpdate(
            identity_and_skills="  后端工程师，擅长 Python  ",
            long_term_constraints=["工作日晚上不加班", "工作日晚上不加班", " "],
            memory_entries=[
                PersonaMemoryEntry(id="e1", fact="偏好深色主题", updated_at="2026-01-01T00:00:00"),
            ],
        ),
    )
    persona = service.get_or_create_persona(1)
    assert persona.identity_and_skills == "后端工程师，擅长 Python"
    assert persona.long_term_constraints == ["工作日晚上不加班"]
    assert len(persona.memory_entries) == 1
    # 未提交的维度保持不变
    assert persona.execution_style == ""

    # 局部修改：编辑条目 + 关闭开关
    service.update_persona(
        1,
        UserPersonaUpdate(
            memory_enabled=False,
            memory_entries=[
                PersonaMemoryEntry(id="e1", fact="偏好浅色主题", updated_at="2026-01-02T00:00:00"),
            ],
        ),
    )
    persona = service.get_or_create_persona(1)
    assert persona.memory_enabled is False
    assert persona.identity_and_skills == "后端工程师，擅长 Python"
    assert persona.memory_entries[0]["fact"] == "偏好浅色主题"


def test_update_persona_keeps_at_most_24_entries(service):
    entries = [
        PersonaMemoryEntry(id=f"e{i}", fact=f"长期事实第{i}条", updated_at="2026-01-01T00:00:00")
        for i in range(30)
    ]
    service.update_persona(1, UserPersonaUpdate(memory_entries=entries))
    persona = service.get_or_create_persona(1)
    assert len(persona.memory_entries) == MAX_MEMORY_ENTRIES
    # 保留最近的条目
    assert persona.memory_entries[-1]["fact"] == "长期事实第29条"
    assert persona.memory_entries[0]["fact"] == "长期事实第6条"


def test_clear_persona_keeps_memory_enabled(service):
    service.update_persona(
        1,
        UserPersonaUpdate(
            memory_enabled=False,
            identity_and_skills="后端工程师",
            execution_style="喜欢小步快跑",
            long_term_constraints=["周末不工作"],
            decision_preferences=["先做重要的事"],
            custom_notes="备注",
            memory_entries=[
                PersonaMemoryEntry(id="e1", fact="偏好深色主题", updated_at="2026-01-01T00:00:00"),
            ],
        ),
    )
    persona = service.clear_persona(1)
    assert persona.memory_enabled is False
    assert persona.identity_and_skills == ""
    assert persona.execution_style == ""
    assert persona.rhythm_and_energy == ""
    assert persona.long_term_constraints == []
    assert persona.decision_preferences == []
    assert persona.custom_notes == ""
    assert persona.memory_entries == []
    assert service.to_response(persona).prompt_preview == ""


# ==================== merge_persona_patch ====================

def test_merge_persona_patch_gentle_merge_and_dedupe(service):
    service.update_persona(
        1,
        UserPersonaUpdate(
            identity_and_skills="后端工程师",
            long_term_constraints=["周末不工作"],
        ),
    )
    patch = UserPersonaMergePatch(
        identity_and_skills="擅长 Python",
        execution_style="",  # 空串不得覆盖
        long_term_constraints=["周末不工作", "晚上十点后不排任务", "周末不工作"],
        new_facts=["偏好深色主题", "  偏好深色主题 ", {"fact": "习惯先列大纲再写作", "category": "style"}],
        source="conversation",
    )
    persona, added = service.merge_persona_patch(1, patch)
    assert persona.identity_and_skills == "后端工程师；擅长 Python"
    assert persona.execution_style == ""
    assert persona.long_term_constraints == ["周末不工作", "晚上十点后不排任务"]
    assert added == ["偏好深色主题", "习惯先列大纲再写作"]
    assert len(persona.memory_entries) == 2
    assert persona.memory_entries[1]["category"] == "style"
    assert persona.memory_entries[0]["source"] == "conversation"

    # 再次合并同样内容：完全去重，无新增
    persona, added_again = service.merge_persona_patch(1, patch)
    assert added_again == []
    assert len(persona.memory_entries) == 2
    assert persona.identity_and_skills == "后端工程师；擅长 Python"


def test_merge_persona_patch_truncates_text_and_lists(service):
    persona, _ = service.merge_persona_patch(
        1,
        UserPersonaMergePatch(
            identity_and_skills="长" * 600,
            long_term_constraints=[f"约束条目{i}" for i in range(20)],
            decision_preferences=[f"偏好条目{i}" for i in range(20)],
        ),
    )
    assert len(persona.identity_and_skills) <= MAX_TEXT_DIM_CHARS
    assert len(persona.long_term_constraints) == MAX_LIST_ITEMS
    assert len(persona.decision_preferences) == MAX_LIST_ITEMS


def test_merge_persona_patch_caps_memory_entries_at_24(service):
    _, added = service.merge_persona_patch(
        1,
        UserPersonaMergePatch(new_facts=[f"长期事实{i}" for i in range(30)]),
    )
    assert len(added) == 30  # 全部为新增事实
    persona = service.get_or_create_persona(1)
    assert len(persona.memory_entries) == MAX_MEMORY_ENTRIES
    assert persona.memory_entries[-1]["fact"] == "长期事实29"
    assert persona.memory_entries[0]["fact"] == "长期事实6"


def test_merge_persona_patch_skips_when_memory_disabled(service):
    service.update_persona(1, UserPersonaUpdate(memory_enabled=False))
    persona, added = service.merge_persona_patch(
        1,
        UserPersonaMergePatch(
            identity_and_skills="不应写入",
            long_term_constraints=["不应写入"],
            new_facts=["不应写入的事实"],
        ),
    )
    assert added == []
    assert persona.identity_and_skills == ""
    assert persona.long_term_constraints == []
    assert persona.memory_entries == []


# ==================== format_persona_prompt_block ====================

def test_format_persona_prompt_block_empty_cases(service):
    assert format_persona_prompt_block(None) == ""
    empty_persona = service.get_or_create_persona(1)
    assert format_persona_prompt_block(empty_persona) == ""

    service.update_persona(1, UserPersonaUpdate(identity_and_skills="后端工程师"))
    persona = service.get_or_create_persona(1)
    assert format_persona_prompt_block(persona) != ""
    service.update_persona(1, UserPersonaUpdate(memory_enabled=False))
    persona = service.get_or_create_persona(1)
    assert format_persona_prompt_block(persona) == ""


def test_format_persona_prompt_block_content_and_budget(service):
    service.update_persona(
        1,
        UserPersonaUpdate(
            identity_and_skills="后端工程师，擅长 Python",
            execution_style="喜欢小步快跑",
            rhythm_and_energy="夜猫子，晚上精力最好",
            long_term_constraints=["周末不工作"],
            decision_preferences=["先做重要的事"],
            custom_notes="长期在学 MySQL",
            memory_entries=[
                PersonaMemoryEntry(id="e1", fact="偏好深色主题", updated_at="2026-01-01T00:00:00"),
            ],
        ),
    )
    persona = service.get_or_create_persona(1)
    block = format_persona_prompt_block(persona)
    assert block.startswith(PROMPT_BLOCK_TITLE)
    assert "身份与技能：后端工程师，擅长 Python" in block
    assert "长期约束：周末不工作" in block
    assert "偏好深色主题" in block
    assert len(block) <= 900

    for budget in (60, 120, 300):
        compact = format_persona_prompt_block(persona, max_chars=budget)
        assert len(compact) <= budget
        assert compact.startswith(PROMPT_BLOCK_TITLE[:budget])

    assert format_persona_prompt_block(persona, max_chars=0) == ""


def test_get_prompt_block_safe_degrades_on_query_error(service):
    service.update_persona(1, UserPersonaUpdate(identity_and_skills="后端工程师"))
    assert service.get_prompt_block(1) != ""
    with patch.object(service.db, "query", side_effect=RuntimeError("db down")):
        assert service.get_prompt_block(1) == ""


# ==================== distill_from_conversation ====================

def test_distill_writes_silently_when_should_update_true(service):
    llm_payload = {
        "should_update": True,
        "identity_and_skills": "后端工程师",
        "execution_style": "",
        "rhythm_and_energy": "晚上精力最好",
        "long_term_constraints": ["深夜不排会议"],
        "decision_preferences": [],
        "custom_notes": "",
        "new_facts": ["长期只在晚上写代码"],
    }
    client = _mock_llm_client(content=json.dumps(llm_payload, ensure_ascii=False))
    with patch(f"{SERVICE_MODULE}.resolve_llm_config", return_value=_resolved_config()), \
         patch(f"{SERVICE_MODULE}.get_shared_openai_client", return_value=client) as factory:
        result = service.distill_from_conversation(1, _distill_request())

    assert result.updated is True
    assert result.added_facts == ["长期只在晚上写代码"]
    assert result.persona.identity_and_skills == "后端工程师"
    assert result.persona.rhythm_and_energy == "晚上精力最好"
    assert result.persona.long_term_constraints == ["深夜不排会议"]
    assert result.persona.prompt_preview != ""

    # 静默写入已持久化
    persona = service.get_or_create_persona(1)
    assert persona.memory_entries[0]["fact"] == "长期只在晚上写代码"

    # LLM 调用参数符合契约
    factory.assert_called_once()
    call_kwargs = client.chat.completions.create.call_args.kwargs
    assert call_kwargs["temperature"] == 0.1
    assert call_kwargs["max_tokens"] == 500


def test_distill_accepts_markdown_fenced_json(service):
    payload = '```json\n{"should_update": true, "new_facts": ["习惯用番茄钟工作"]}\n```'
    client = _mock_llm_client(content=payload)
    with patch(f"{SERVICE_MODULE}.resolve_llm_config", return_value=_resolved_config()), \
         patch(f"{SERVICE_MODULE}.get_shared_openai_client", return_value=client):
        result = service.distill_from_conversation(1, _distill_request())
    assert result.updated is True
    assert result.added_facts == ["习惯用番茄钟工作"]


def test_distill_no_update_when_should_update_false(service):
    client = _mock_llm_client(content='{"should_update": false}')
    with patch(f"{SERVICE_MODULE}.resolve_llm_config", return_value=_resolved_config()), \
         patch(f"{SERVICE_MODULE}.get_shared_openai_client", return_value=client):
        result = service.distill_from_conversation(1, _distill_request("今天天气不错，帮我随便看看"))
    assert result.updated is False
    assert result.added_facts == []
    assert result.persona.memory_entries == []
    assert service.get_or_create_persona(1).memory_entries == []


def test_distill_safe_degrades_on_llm_exception(service):
    client = _mock_llm_client(side_effect=RuntimeError("llm unavailable"))
    with patch(f"{SERVICE_MODULE}.resolve_llm_config", return_value=_resolved_config()), \
         patch(f"{SERVICE_MODULE}.get_shared_openai_client", return_value=client):
        result = service.distill_from_conversation(1, _distill_request())
    assert result.updated is False
    assert result.added_facts == []
    assert service.get_or_create_persona(1).memory_entries == []


def test_distill_safe_degrades_on_invalid_json(service):
    client = _mock_llm_client(content="这不是 JSON {{{")
    with patch(f"{SERVICE_MODULE}.resolve_llm_config", return_value=_resolved_config()), \
         patch(f"{SERVICE_MODULE}.get_shared_openai_client", return_value=client):
        result = service.distill_from_conversation(1, _distill_request())
    assert result.updated is False
    assert service.get_or_create_persona(1).memory_entries == []


def test_distill_skips_without_api_key(service):
    with patch(f"{SERVICE_MODULE}.resolve_llm_config", return_value=_resolved_config(api_key="")), \
         patch(f"{SERVICE_MODULE}.get_shared_openai_client") as factory:
        result = service.distill_from_conversation(1, _distill_request())
    assert result.updated is False
    factory.assert_not_called()


def test_distill_skips_short_message_and_disabled_memory(service):
    with patch(f"{SERVICE_MODULE}.resolve_llm_config") as resolver:
        result = service.distill_from_conversation(1, _distill_request("好的"))
        assert result.updated is False
        resolver.assert_not_called()

        service.update_persona(1, UserPersonaUpdate(memory_enabled=False))
        result = service.distill_from_conversation(1, _distill_request())
        assert result.updated is False
        resolver.assert_not_called()