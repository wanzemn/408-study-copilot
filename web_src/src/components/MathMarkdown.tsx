import React, { useMemo } from 'react';
import katex from 'katex';

interface MathMarkdownProps {
  text: string;
  className?: string;
}

function renderInline(line: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|`[^`\n]+?`|\*\*[^*\n]+?\*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > last) {
      tokens.push(<span key={key++}>{line.slice(last, match.index)}</span>);
    }
    const raw = match[0];
    if (raw.startsWith('$$') && raw.endsWith('$$')) {
      const expr = raw.slice(2, -2).trim();
      try {
        const html = katex.renderToString(expr, { displayMode: true, throwOnError: false });
        tokens.push(<div key={key++} className="my-2 overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />);
      } catch {
        tokens.push(<code key={key++}>{raw}</code>);
      }
    } else if (raw.startsWith('$') && raw.endsWith('$')) {
      const expr = raw.slice(1, -1).trim();
      try {
        const html = katex.renderToString(expr, { displayMode: false, throwOnError: false });
        tokens.push(<span key={key++} dangerouslySetInnerHTML={{ __html: html }} />);
      } catch {
        tokens.push(<code key={key++}>{raw}</code>);
      }
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="rounded bg-[#eae4db] px-1.5 py-0.5 font-mono text-[0.9em] text-[#6d3b7d] border border-[#dcd4c9]"
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-[#1f1a18]">
          {raw.slice(2, -2)}
        </strong>
      );
    }
    last = match.index + raw.length;
  }

  if (last < line.length) {
    tokens.push(<span key={key++}>{line.slice(last)}</span>);
  }
  return tokens;
}

export const MathMarkdown: React.FC<MathMarkdownProps> = ({ text, className = '' }) => {
  const blocks = useMemo(() => {
    const parts: Array<{ type: 'code' | 'text'; content: string; lang?: string }> = [];
    const fenceRe = /```(\w*)\n([\s\S]*?)```/g;
    let last = 0;
    let m: RegExpExecArray | null;

    while ((m = fenceRe.exec(text)) !== null) {
      if (m.index > last) {
        parts.push({ type: 'text', content: text.slice(last, m.index) });
      }
      parts.push({ type: 'code', lang: m[1] || 'c', content: m[2].replace(/\n$/, '') });
      last = m.index + m[0].length;
    }
    if (last < text.length) {
      parts.push({ type: 'text', content: text.slice(last) });
    }
    return parts;
  }, [text]);

  return (
    <div className={`space-y-2 leading-relaxed ${className}`}>
      {blocks.map((blk, i) => {
        if (blk.type === 'code') {
          return (
            <pre
              key={i}
              className="overflow-x-auto rounded-lg border border-[#dcd5ca] bg-[#ece7df] px-3.5 py-2.5 font-mono text-[13px] leading-5 text-[#2d2623]"
            >
              <code>{blk.content}</code>
            </pre>
          );
        }
        const lines = blk.content
          .split('\n')
          .filter((l, idx, arr) => !(l.trim() === '' && (idx === 0 || idx === arr.length - 1)));
        return (
          <div key={i} className="space-y-1">
            {lines.map((ln, j) => (
              <p key={j} className="m-0">
                {renderInline(ln)}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
};
