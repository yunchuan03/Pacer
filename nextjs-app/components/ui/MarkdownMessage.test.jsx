import { describe, it, expect, beforeAll, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import MarkdownMessage from './MarkdownMessage';

const { mockMermaidInitialize, mockMermaidRender } = vi.hoisted(() => ({
  mockMermaidInitialize: vi.fn(),
  mockMermaidRender: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: {
    initialize: mockMermaidInitialize,
    render: mockMermaidRender,
  },
}));

describe('MarkdownMessage', () => {
  beforeEach(() => {
    mockMermaidRender.mockReset();
    mockMermaidRender.mockResolvedValue({
      svg: '<svg data-testid="rendered-mermaid"><g>A->B</g></svg>',
    });
  });
  it('renders headings, bold, inline code, lists, and safe links', () => {
    const md = [
      '### 核心建议',
      '',
      '先做 **最小闭环**，使用 `FastAPI` 完成接口。',
      '',
      '- 第一步：建表',
      '- 第二步：联调 [官方文档](https://fastapi.tiangolo.com)',
      '',
      '1. 写单测',
      '2. 上线验证',
    ].join('\n');

    const { container } = render(<MarkdownMessage content={md} />);

    expect(screen.getByText('核心建议')).toBeInTheDocument();
    expect(screen.getByText('最小闭环').tagName).toBe('STRONG');
    expect(screen.getByText('FastAPI').tagName).toBe('CODE');
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelectorAll('ol li')).toHaveLength(2);
    expect(screen.getByRole('link', { name: '官方文档' })).toHaveAttribute(
      'href',
      'https://fastapi.tiangolo.com'
    );
  });

  it('hides structured json fallback blocks when hideStructuredJsonBlock is enabled', () => {
    const md = [
      '已为你拆出候选项目。',
      '',
      '```json',
      '{"summary":"test","candidateProjects":[]}',
      '```',
    ].join('\n');

    render(<MarkdownMessage content={md} hideStructuredJsonBlock />);
    expect(screen.getByText('已为你拆出候选项目。')).toBeInTheDocument();
    expect(screen.queryByText(/candidateProjects/)).not.toBeInTheDocument();
  });

  it('renders GFM tables with header cells, body cells and alignment', () => {
    const md = [
      '下面是一周安排：',
      '',
      '| 星期 | 任务 | 时长 |',
      '| :--- | :---: | ---: |',
      '| 周一 | 整理素材 | 1h |',
      '| 周二 | 写初稿 | 2h |',
      '',
      '上面就是全部安排。',
    ].join('\n');

    const { container } = render(<MarkdownMessage content={md} />);

    const table = container.querySelector('table');
    expect(table).toBeTruthy();
    expect(container.querySelectorAll('thead th')).toHaveLength(3);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.querySelectorAll('tbody td')).toHaveLength(6);

    const headerCells = container.querySelectorAll('thead th');
    expect(headerCells[0]).toHaveTextContent('星期');
    expect(headerCells[0].className).toContain('text-left');
    expect(headerCells[1].className).toContain('text-center');
    expect(headerCells[2].className).toContain('text-right');

    expect(screen.getByText('整理素材')).toBeInTheDocument();
    expect(screen.getByText('写初稿')).toBeInTheDocument();

    // 表格前后的普通文本仍然是段落，说明表格块没有吞掉上下文
    expect(screen.getByText('下面是一周安排：')).toHaveProperty('tagName', 'P');
    expect(screen.getByText('上面就是全部安排。')).toHaveProperty('tagName', 'P');
  });

  it('renders table cells without a leading and trailing pipe', () => {
    const md = ['阶段 | 目标', '--- | ---', '第一周 | 跑通链路'].join('\n');
    const { container } = render(<MarkdownMessage content={md} />);

    expect(container.querySelectorAll('thead th')).toHaveLength(2);
    expect(screen.getByText('跑通链路')).toBeInTheDocument();
  });

  it('keeps strong/bold markup and inline code working inside table cells', () => {
    const md = ['| 方案 | 结论 |', '| --- | --- |', '| **A 方案** | 用 `FastAPI` |'].join('\n');
    const { container } = render(<MarkdownMessage content={md} />);

    const strong = container.querySelector('tbody strong');
    expect(strong).toHaveTextContent('A 方案');
    const code = container.querySelector('tbody code');
    expect(code).toHaveTextContent('FastAPI');
  });

  it('supports pipes escaped inside a table cell', () => {
    const md = ['| 表达式 | 含义 |', '| --- | --- |', '| a \\| b | 或 |'].join('\n');
    render(<MarkdownMessage content={md} />);
    expect(screen.getByText('a | b')).toBeInTheDocument();
  });

  it('does not split a table cell that contains a $|a|$ formula', async () => {
    const md = ['| 公式 | 说明 |', '| --- | --- |', '| $|x|$ | 绝对值 |'].join('\n');
    const { container } = render(<MarkdownMessage content={md} />);

    expect(container.querySelectorAll('thead th')).toHaveLength(2);
    expect(container.querySelectorAll('tbody td')).toHaveLength(2);
    await waitFor(() => {
      expect(container.querySelector('tbody .katex')).toBeTruthy();
    });
  });

  it('renders multiplication signs inside math instead of treating them as emphasis', async () => {
    const md = '总计 $2 * 3 * 4 = 24$ 件。';
    const { container } = render(<MarkdownMessage content={md} />);

    await waitFor(() => {
      expect(container.querySelector('.katex')).toBeTruthy();
    });
    expect(container.querySelector('em')).toBeNull();
  });

  describe('LaTeX math', () => {
    beforeAll(async () => {
      // 预热动态 import，避免首个用例等待 chunk 加载
      await import('katex');
    });

    it('renders inline $...$ and \\(...\\) formulas via KaTeX', async () => {
      const md = '质能方程 $E = mc^2$ 与行内 \\(a^2 + b^2 = c^2\\) 都在这里。';
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2);
      });
      expect(container.querySelector('.katex-mathml math')).toBeTruthy();
      // 原始 $ 定界符不应残留在文案里
      expect(container.textContent).not.toContain('$E = mc^2$');
    });

    it('renders block $$...$$ formulas in display mode', async () => {
      const md = ['推导如下：', '', '$$', '\\int_0^1 x^2 dx = \\frac{1}{3}', '$$', '', '结论完毕。'].join(
        '\n'
      );
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(container.querySelector('.katex-display')).toBeTruthy();
      });
      expect(screen.getByText('推导如下：')).toBeInTheDocument();
      expect(screen.getByText('结论完毕。')).toBeInTheDocument();
    });

    it('renders one-line $$...$$ blocks as display math', async () => {
      const md = '结果：\n\n$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$\n\n完成。';
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(container.querySelector('.katex-display')).toBeTruthy();
      });
    });

    it('renders ```math fenced blocks as display math', async () => {
      const md = ['```math', '\\frac{a}{b}', '```'].join('\n');
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(container.querySelector('.katex-display')).toBeTruthy();
      });
      expect(container.querySelector('pre')).toBeNull();
    });

    it('keeps math delimiters out of ordinary currency-like text', () => {
      const md = '预算约 $5 到 $10 之间，这不应当被当成公式。';
      const { container } = render(<MarkdownMessage content={md} />);
      expect(container.querySelector('.katex')).toBeNull();
      expect(container.textContent).toContain('$5 到 $10');
    });

    it('falls back to raw text when a formula is unparseable', async () => {
      const md = '坏公式：$\\frac{1}{$';
      const { container } = render(<MarkdownMessage content={md} />);
      // 不应抛错，且内容仍然可见
      await waitFor(() => {
        expect(container.textContent).toContain('坏公式');
      });
    });

    it('renders \\[...\\] block formulas in display mode', async () => {
      const md = ['公式如下：', '', '\\[', '\\alpha + \\beta = \\gamma', '\\]'].join('\n');
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(container.querySelector('.katex-display')).toBeTruthy();
      });
    });
  });

  describe('Mermaid diagrams', () => {
    it('renders mermaid fenced blocks as SVG without wrapping in <pre>', async () => {
      const md = ['流程图：', '', '```mermaid', 'graph TD;', '  A-->B;', '```'].join('\n');
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(container.querySelector('[data-markdown-mermaid="true"] svg')).toBeTruthy();
      });
      expect(container.querySelector('pre')).toBeNull();
      expect(mockMermaidRender).toHaveBeenCalledTimes(1);
    });

    it('falls back to raw mermaid definition when rendering fails', async () => {
      mockMermaidRender.mockRejectedValueOnce(new Error('invalid syntax'));
      const md = ['```mermaid', 'invalid diagram', '```'].join('\n');
      const { container } = render(<MarkdownMessage content={md} />);

      await waitFor(() => {
        expect(screen.getByText('图表渲染失败，以下为原始定义：')).toBeInTheDocument();
      });
      expect(container.querySelector('pre code')).toHaveTextContent('invalid diagram');
    });
  });
});
