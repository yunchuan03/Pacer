'use client';

import React from 'react';
import 'katex/dist/katex.min.css';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { cn } from '@/utils/cn';
import MermaidDiagram from './MermaidDiagram';

const STRUCTURED_JSON_BLOCK_REGEX = /```json\s*[\s\S]*?```/gi;

export function stripStructuredJsonBlocks(content = '') {
  const raw = typeof content === 'string' ? content : String(content ?? '');
  return raw.replace(STRUCTURED_JSON_BLOCK_REGEX, '').trim();
}
const FENCE_LINE_REGEX = /^(\s*)(`{3,}|~{3,})/;
const STANDALONE_DOUBLE_DOLLAR_REGEX = /^(\s*)\$\$(.+?)\$\$(\s*)$/;
const MERMAID_CLASS_REGEX = /(?:^|\s)language-mermaid(?:\s|$)/i;

const ALIGN_CLASS_MAP = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

/**
 * 跳过行内代码段（`...` / ``...``），仅对普通文本片段应用转换函数。
 */
function transformOutsideInlineCode(text, transform) {
  let result = '';
  let plainStart = 0;
  let i = 0;

  while (i < text.length) {
    if (text[i] === '`') {
      let tickCount = 0;
      while (i + tickCount < text.length && text[i + tickCount] === '`') {
        tickCount += 1;
      }
      const closer = '`'.repeat(tickCount);
      const closeIndex = text.indexOf(closer, i + tickCount);
      if (closeIndex !== -1) {
        if (i > plainStart) {
          result += transform(text.slice(plainStart, i));
        }
        result += text.slice(i, closeIndex + tickCount);
        i = closeIndex + tickCount;
        plainStart = i;
        continue;
      }
      i += tickCount;
      continue;
    }
    i += 1;
  }

  if (plainStart < text.length) {
    result += transform(text.slice(plainStart));
  }
  return result;
}

/**
 * 将表格行内公式中的裸 `|` 转为语义等价的 `\vert`，
 * 避免 remark-gfm 先按 `|` 拆分表格列导致公式被截断。
 */
function escapePipeInMathFormula(formula) {
  let out = '';
  for (let i = 0; i < formula.length; i += 1) {
    const ch = formula[i];
    if (ch === '\\' && i + 1 < formula.length) {
      out += ch + formula[i + 1];
      i += 1;
      continue;
    }
    if (ch === '|') {
      const next = formula[i + 1] || '';
      out += /[a-zA-Z]/.test(next) ? '\\vert ' : '\\vert';
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * 处理单行普通文本（不含行内代码）中的公式语法归一化与货币保护：
 * 1. 将 `\(...\)` 转为 `$...$`，兼容 remark-math。
 * 2. 保护普通货币文本（如 `$5 到 $10`），仅保留合法的行内公式配对：
 *    - 开始 `$` 后不能紧跟空白；
 *    - 结束 `$` 前不能紧跟空白，且其后不能紧跟数字。
 * 3. 在表格行内，将公式中的裸 `|` 转为 `\vert`。
 */
function normalizeInlineMathSegment(segment, { isTableLine = false } = {}) {
  // 1) 将行内 \( ... \) 转为 $...$
  const converted = segment.replace(/(^|[^\\])\\\((.+?)\\\)/g, (_, prefix, expr) => {
    const trimmed = expr.trim();
    if (!trimmed) {
      return `${prefix}\\(${expr}\\)`;
    }
    const body = isTableLine ? escapePipeInMathFormula(trimmed) : trimmed;
    return `${prefix}$${body}$`;
  });

  if (!converted.includes('$')) {
    return converted;
  }

  // 2) 扫描单个 `$`（跳过 `$$` 与已转义 `\$`），按 Pandoc 数学定界规则区分公式与货币
  let out = '';
  let i = 0;

  while (i < converted.length) {
    const ch = converted[i];

    // 保留转义字符（包括 \$）
    if (ch === '\\' && i + 1 < converted.length) {
      out += ch + converted[i + 1];
      i += 2;
      continue;
    }

    // 处理 $$...$$ 片段（保持原样，表格行内同步转义裸 |）
    if (ch === '$' && converted[i + 1] === '$') {
      const closeIndex = converted.indexOf('$$', i + 2);
      if (closeIndex !== -1) {
        const inner = converted.slice(i + 2, closeIndex);
        const body = isTableLine ? escapePipeInMathFormula(inner) : inner;
        out += `$$${body}$$`;
        i = closeIndex + 2;
        continue;
      }
      out += '$$';
      i += 2;
      continue;
    }

    if (ch === '$') {
      const nextChar = converted[i + 1];
      // 开始 `$` 后紧跟空白或行尾 -> 不是公式，转义为普通字符
      if (!nextChar || /\s/.test(nextChar)) {
        out += '\\$';
        i += 1;
        continue;
      }

      // 向后寻找合法的闭合 `$`
      let closeIndex = -1;
      for (let j = i + 1; j < converted.length; j += 1) {
        if (converted[j] === '\\') {
          j += 1;
          continue;
        }
        if (converted[j] === '$') {
          // 遇到 `$$` 说明不是单 `$` 行内公式闭合
          if (converted[j + 1] === '$') {
            break;
          }
          const prevChar = converted[j - 1];
          const afterChar = converted[j + 1] || '';
          const validClose = !/\s/.test(prevChar) && !/\d/.test(afterChar);
          if (validClose) {
            closeIndex = j;
          }
          break;
        }
      }

      if (closeIndex !== -1) {
        const inner = converted.slice(i + 1, closeIndex);
        const body = isTableLine ? escapePipeInMathFormula(inner) : inner;
        out += `$${body}$`;
        i = closeIndex + 1;
      } else {
        // 无法合法闭合的 `$`（例如 `$5 到 $10`），转义以免误判为公式
        out += '\\$';
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * 在交给 remark-gfm / remark-math 解析前对 Markdown 做轻量、安全归一化：
 * - 跳过围栏代码块与行内代码；
 * - 支持 `\[...\]` 与 `\(...\)` 标准 LaTeX 定界符；
 * - 将独立单行 `$$...$$` 展开为多行块级公式，确保 KaTeX 以 display 模式渲染；
 * - 保护表格行公式中的 `|` 以及正文中的普通货币符号 `$5`。
 */
function preprocessMarkdown(markdownText) {
  if (!markdownText) {
    return '';
  }

  const lines = markdownText.replace(/\r\n?/g, '\n').split('\n');
  const output = [];

  let activeFenceChar = '';
  let activeFenceLen = 0;
  let inBracketMath = false;
  let bracketMathLines = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const fenceMatch = line.match(FENCE_LINE_REGEX);

    if (activeFenceChar) {
      output.push(line);
      if (
        fenceMatch &&
        fenceMatch[2][0] === activeFenceChar &&
        fenceMatch[2].length >= activeFenceLen &&
        line.trim().replace(new RegExp(`^\\${activeFenceChar}+`), '') === ''
      ) {
        activeFenceChar = '';
        activeFenceLen = 0;
      }
      continue;
    }

    if (!inBracketMath && fenceMatch) {
      activeFenceChar = fenceMatch[2][0];
      activeFenceLen = fenceMatch[2].length;
      output.push(line);
      continue;
    }

    // 处理多行 \[ ... \] 块级公式
    if (inBracketMath) {
      const closePos = line.indexOf('\\]');
      if (closePos !== -1) {
        const before = line.slice(0, closePos);
        if (before.trim()) {
          bracketMathLines.push(before);
        }
        output.push('$$', ...bracketMathLines, '$$');
        inBracketMath = false;
        bracketMathLines = [];
        const after = line.slice(closePos + 2).trim();
        if (after) {
          output.push(
            transformOutsideInlineCode(after, (seg) => normalizeInlineMathSegment(seg))
          );
        }
      } else {
        bracketMathLines.push(line);
      }
      continue;
    }

    const trimmed = line.trim();

    // 单行 \[ ... \]
    if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length >= 4) {
      const inner = trimmed.slice(2, -2).trim();
      if (inner) {
        output.push('$$', inner, '$$');
        continue;
      }
    }

    // 多行 \[ 起始
    if (trimmed.startsWith('\\[')) {
      inBracketMath = true;
      bracketMathLines = [];
      const rest = trimmed.slice(2);
      if (rest.trim()) {
        bracketMathLines.push(rest);
      }
      continue;
    }

    // 独立成行的单行 $$...$$ 展开为多行块级公式，触发 KaTeX display mode
    const standaloneMatch = line.match(STANDALONE_DOUBLE_DOLLAR_REGEX);
    if (standaloneMatch && !standaloneMatch[2].includes('$$')) {
      const indent = standaloneMatch[1];
      const inner = standaloneMatch[2].trim();
      if (inner) {
        output.push(`${indent}$$`, `${indent}${inner}`, `${indent}$$`);
        continue;
      }
    }

    const isTableLine = trimmed.includes('|');
    const normalized = transformOutsideInlineCode(line, (seg) =>
      normalizeInlineMathSegment(seg, { isTableLine })
    );
    output.push(normalized);
  }

  // 若遇到未闭合的 \[，降级按原样保留，不丢内容
  if (inBracketMath) {
    output.push('\\[', ...bracketMathLines);
  }

  return output.join('\n');
}

/** 从 children 树里还原出纯文本，供 mermaid 作为图表源码。 */
function extractNodeText(children) {
  if (children === null || children === undefined || children === false) {
    return '';
  }
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractNodeText).join('');
  }
  if (React.isValidElement(children)) {
    return extractNodeText(children.props?.children);
  }
  return '';
}

const makeHeading = (level) => {
  const className =
    level <= 2
      ? 'pt-1 font-display text-sm font-semibold text-ink'
      : 'pt-0.5 font-sans text-sm font-semibold text-ink';
  const Tag = `h${level}`;
  const Heading = ({ children }) => <Tag className={className}>{children}</Tag>;
  Heading.displayName = `MarkdownHeading${level}`;
  return Heading;
};

const getAlignClass = (style) => ALIGN_CLASS_MAP[style?.textAlign] || '';

const MARKDOWN_COMPONENTS = {
  h1: makeHeading(1),
  h2: makeHeading(2),
  h3: makeHeading(3),
  h4: makeHeading(4),
  p: ({ children }) => <p className="break-words">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  em: ({ children }) => <em className="italic text-ink-body">{children}</em>,
  del: ({ children }) => <del className="text-ink-muted">{children}</del>,
  a: ({ href, children }) => {
    const safe = typeof href === 'string' && /^(https?:|mailto:)/i.test(href);
    if (!safe) {
      return <span>{children}</span>;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-slate-ink underline decoration-slate-ink/40 underline-offset-2 transition-colors hover:text-ink"
      >
        {children}
      </a>
    );
  },
  ul: ({ children, className }) => (
    <ul
      className={cn(
        'space-y-1 pl-5',
        String(className || '').includes('contains-task-list')
          ? 'list-none pl-1'
          : 'list-disc'
      )}
    >
      {children}
    </ul>
  ),
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="break-words">{children}</li>,
  input: ({ type, checked }) =>
    type === 'checkbox' ? (
      <input
        type="checkbox"
        checked={Boolean(checked)}
        disabled
        readOnly
        className="mr-1.5 h-3 w-3 translate-y-[1px] accent-ink"
      />
    ) : null,
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-rule bg-paper-muted/40 py-1 pl-3 pr-2 text-xs leading-5 text-ink-muted">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-rule" />,
  // remark-math + rehype-katex 会把公式渲染成 <span class="katex">，
  // 因此 code/pre 只需处理真正的代码块与 mermaid 图表。
  code: ({ className: codeClassName, children }) => {
    const language = /language-([\w-]+)/.exec(codeClassName || '')?.[1]?.toLowerCase();
    const source = extractNodeText(children);
    const isBlock = Boolean(language) || source.includes('\n');

    if (isBlock && language === 'mermaid') {
      return <MermaidDiagram chart={source} />;
    }
    if (isBlock) {
      return (
        <code className={cn('font-mono', codeClassName)} data-code-block="true">
          {children}
        </code>
      );
    }
    return (
      <code className="rounded border border-rule/80 bg-paper-muted px-1 py-0.5 font-mono text-[0.85em] text-ink">
        {children}
      </code>
    );
  },
  pre: ({ children }) => {
    // react-markdown 会把围栏代码块渲染成 <pre><code className="language-xxx" /></pre>，
    // 当语言为 mermaid 时直接透传子组件，不再套代码块外壳。
    const onlyChild =
      React.Children.count(children) === 1 ? React.Children.only(children) : null;
    const childClassName = React.isValidElement(onlyChild) ? onlyChild.props?.className || '' : '';
    if (
      (React.isValidElement(onlyChild) && onlyChild.type === MermaidDiagram) ||
      MERMAID_CLASS_REGEX.test(childClassName)
    ) {
      return <>{children}</>;
    }
    return (
      <pre className="overflow-x-auto rounded-md border border-rule bg-paper-muted/70 p-2.5 font-mono text-xs leading-5 text-ink">
        {children}
      </pre>
    );
  },
  table: ({ children }) => (
    <div
      data-markdown-table="true"
      className="my-1 w-full max-w-full overflow-x-auto rounded-md border border-rule"
    >
      <table className="w-full min-w-full border-collapse text-left text-xs leading-5">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-paper-muted/70">{children}</thead>,
  tr: ({ children }) => <tr className="border-t border-rule">{children}</tr>,
  th: ({ children, style }) => (
    <th
      style={style}
      className={cn(
        'whitespace-nowrap border-rule px-2.5 py-1.5 align-top font-semibold text-ink',
        getAlignClass(style)
      )}
    >
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td
      style={style}
      className={cn(
        'border-rule px-2.5 py-1.5 align-top break-words text-ink-body',
        getAlignClass(style)
      )}
    >
      {children}
    </td>
  ),
};

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: 'ignore' }]];

/**
 * 安全、纯 React 的 AI Markdown 渲染器（对齐 Paper & Cadence 视觉规范）。
 *
 * 解析全部交给官方依赖组合：
 * - react-markdown + remark-gfm：GFM（表格、删除线、任务列表、自动链接）
 * - remark-math + rehype-katex：`$...$` / `$$...$$` / `\(...\)` / `\[...\]` LaTeX 公式
 * - mermaid：```mermaid 代码块渲染为流程图 / 时序图
 *
 * 安全：react-markdown 默认不渲染原始 HTML（未启用 rehype-raw），
 * 自定义 a 组件做了协议白名单，mermaid 使用 securityLevel: 'strict'。
 */
const MarkdownMessage = React.memo(function MarkdownMessage({
  content = '',
  className = '',
  hideStructuredJsonBlock = false,
}) {
  const raw = typeof content === 'string' ? content : String(content ?? '');
  const cleaned = hideStructuredJsonBlock
    ? raw.replace(STRUCTURED_JSON_BLOCK_REGEX, '').trim()
    : raw.trim();

  const prepared = React.useMemo(() => preprocessMarkdown(cleaned), [cleaned]);

  if (!cleaned) {
    return null;
  }

  return (
    <div
      className={cn(
        'markdown-body space-y-2 break-words text-sm leading-6 text-ink-body',
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {prepared}
      </ReactMarkdown>
    </div>
  );
});

export default MarkdownMessage;
