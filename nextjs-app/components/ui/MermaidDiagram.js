'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/utils/cn';

// mermaid 体积很大（含 d3/dagre），仅在真正出现图表时才动态加载
let mermaidPromise = null;

function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((mod) => {
        const mermaid =
          (mod?.default && typeof mod.default.initialize === 'function' && mod.default) ||
          (mod && typeof mod.initialize === 'function' && mod) ||
          (typeof globalThis !== 'undefined' &&
            globalThis.mermaid &&
            typeof globalThis.mermaid.initialize === 'function' &&
            globalThis.mermaid) ||
          null;
        if (!mermaid) {
          return null;
        }
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict', // 禁止图表中的 HTML/脚本
          theme: 'base',
          fontFamily:
            '"PingFang SC", "Hiragino Sans GB", "Segoe UI", "Microsoft YaHei", sans-serif',
          themeVariables: {
            background: '#FCFBF8',
            primaryColor: '#F5F3EE',
            primaryTextColor: '#23211E',
            primaryBorderColor: '#E3DFD7',
            lineColor: '#858078',
            secondaryColor: '#EDF2F5',
            tertiaryColor: '#FAF3E8',
            fontSize: '13px',
          },
        });
        return mermaid;
      })
      .catch(() => null);
  }
  return mermaidPromise;
}

/**
 * Mermaid 图表：懒加载引擎 + 渲染失败降级为源码。
 * securityLevel: 'strict' 会净化图表内的 HTML，避免注入。
 */
export default function MermaidDiagram({ chart = '', className = '' }) {
  const rawChart = typeof chart === 'string' ? chart.trim() : '';
  const reactId = useId();
  const idRef = useRef(`mermaid-${reactId.replace(/[^a-zA-Z0-9-]/g, '')}`);
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!rawChart) {
      return undefined;
    }

    let cancelled = false;
    setFailed(false);

    loadMermaid().then(async (mermaid) => {
      if (!mermaid || cancelled) {
        if (!mermaid) setFailed(true);
        return;
      }
      try {
        const { svg: rendered } = await mermaid.render(idRef.current, rawChart);
        if (!cancelled) {
          setSvg(rendered);
        }
      } catch {
        if (!cancelled) {
          setFailed(true);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [rawChart]);

  if (!rawChart) {
    return null;
  }

  if (failed) {
    return (
      <div className={cn('space-y-1', className)}>
        <p className="font-sans text-[11px] text-ink-muted">图表渲染失败，以下为原始定义：</p>
        <pre className="overflow-x-auto rounded-md border border-rule bg-paper-muted/70 p-2.5 font-mono text-xs leading-5 text-ink">
          <code>{rawChart}</code>
        </pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div
        className={cn(
          'flex items-center gap-2 rounded-md border border-rule bg-paper-muted/40 px-3 py-2 font-sans text-[11px] text-ink-muted',
          className
        )}
        role="status"
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-muted" />
        <span>正在绘制图表…</span>
      </div>
    );
  }

  return (
    <div
      data-markdown-mermaid="true"
      className={cn(
        'mermaid-block w-full max-w-full overflow-x-auto rounded-md border border-rule bg-paper p-3',
        className
      )}
      // svg 由 mermaid 在 securityLevel: 'strict' 下生成，已净化脚本与事件属性
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
