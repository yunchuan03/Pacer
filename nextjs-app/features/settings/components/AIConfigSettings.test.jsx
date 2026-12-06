import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalProvider, useModal } from '@/context/ModalContext';
import AIConfigSettings from './AIConfigSettings';

const aiConfigMock = vi.hoisted(() => ({
  value: {
    configs: [
      {
        id: 1,
        provider: 'openai',
        model_name: 'gpt-4o-mini',
        api_key: 'sk-1234567890abcdef',
        api_base_url: '',
        max_tokens: 4000,
        temperature: 0.7,
        timeout: 30,
        is_active: true,
        is_tested: true,
      },
    ],
    providers: [{ provider: 'openai', name: 'OpenAI', default_models: ['gpt-4o-mini'] }],
    isLoading: false,
    error: null,
    createConfig: vi.fn(),
    updateConfig: vi.fn(),
    deleteConfig: vi.fn(),
    setActiveConfig: vi.fn(),
    testConnection: vi.fn(),
    testConfigConnection: vi.fn(),
  },
}));

vi.mock('../hooks/useAIConfig', () => ({
  useAIConfig: () => aiConfigMock.value,
}));

const ModalHost = () => {
  const { isOpen, modalContent } = useModal();
  return isOpen ? <div data-testid="modal-host">{modalContent}</div> : null;
};

const renderWithModal = (ui) =>
  render(
    <ModalProvider>
      {ui}
      <ModalHost />
    </ModalProvider>
  );

describe('AIConfigSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not render system prompt editing entry and masks API key prefix/suffix', () => {
    renderWithModal(<AIConfigSettings />);

    expect(screen.queryByText(/System Prompt/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Prompt：/)).not.toBeInTheDocument();
    expect(screen.getByText('sk-1***cdef')).toBeInTheDocument();
    expect(screen.queryByText('sk-1234567890abcdef')).not.toBeInTheDocument();
  });

  it('opens config form and delete ConfirmDialog through ModalContext', () => {
    renderWithModal(<AIConfigSettings />);

    fireEvent.click(screen.getByRole('button', { name: /添加配置/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('添加 AI 配置')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /删除/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('删除 AI 配置')).toBeInTheDocument();
  });

  it('calls testConfigConnection and surfaces message with error details when test fails', async () => {
    aiConfigMock.value.testConfigConnection.mockResolvedValueOnce({
      success: false,
      message: '自定义API连接测试失败: HTTP 404（请求地址: https://example.com/v1/chat/completions）',
      error_details: '{"error":{"message":"model not found"}}',
    });

    renderWithModal(<AIConfigSettings />);

    fireEvent.click(screen.getByRole('button', { name: /测试连接/ }));

    await waitFor(() => {
      expect(aiConfigMock.value.testConfigConnection).toHaveBeenCalledWith(1, 1);
    });

    expect(
      await screen.findByText(/连接测试失败：自定义API连接测试失败: HTTP 404.*详情: .*model not found/)
    ).toBeInTheDocument();
  });
});
