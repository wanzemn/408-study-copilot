import React, { useMemo } from 'react';
import katex from 'katex';

interface MathMarkdownProps {
  text: string;
  className?: string;
}

function renderInline(line: string, noBold = false): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  // Match inline code BEFORE $...$ so MIPS/x86 registers like `$t0~$t9` stay literal code.
  // Bold spans allow single `*` inside (e.g. `**`a*b`**`) without backtracking, and recursively
  // parse nested inline code / KaTeX with `noBold=true` to guarantee bounded depth (max 1).
  const pattern = noBold
    ? /(`[^`\n]+?`|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g
    : /(`[^`\n]+?`|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\*\*(?:[^*\n]|\*(?!\*))+?\*\*)/g;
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
    } else if (!noBold && raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-[#1f1a18]">
          {renderInline(raw.slice(2, -2), true)}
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
        const rawLines = blk.content.split('\n');
        const nodes: React.ReactNode[] = [];
        let idx = 0;
        while (idx < rawLines.length) {
          const cur = rawLines[idx].trim();
          if (!cur) {
            idx += 1;
            continue;
          }
          // Detect Markdown pipe table (header + separator row)
          if (
            cur.startsWith('|') &&
            idx + 1 < rawLines.length &&
            /^\|[\s:|-]+\|?$/.test(rawLines[idx + 1].trim())
          ) {
            const parseCells = (row: string) =>
              row
                .trim()
                .replace(/^\|/, '')
                .replace(/\|$/, '')
                .split('|')
                .map((c) => c.trim());
            const headers = parseCells(rawLines[idx]);
            idx += 2;
            const rows: string[][] = [];
            while (idx < rawLines.length && rawLines[idx].trim().startsWith('|')) {
              rows.push(parseCells(rawLines[idx]));
              idx += 1;
            }
            nodes.push(
              <div key={`tbl-${idx}`} className="my-2 overflow-x-auto rounded-lg border border-[#dcd4c9]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-[#ece6dc] text-[#2b2523]">
                      {headers.map((h, hi) => (
                        <th key={hi} className="border-b border-[#dcd4c9] px-2.5 py-1.5 font-semibold">
                          {renderInline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, ri) => (
                      <tr key={ri} className={ri % 2 === 1 ? 'bg-[#f6f2eb]' : 'bg-[#faf8f4]'}>
                        {headers.map((_, ci) => (
                          <td key={ci} className="border-t border-[#e8e1d7] px-2.5 py-1.5 text-[#3a322e]">
                            {renderInline(r[ci] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            continue;
          }
          nodes.push(
            <p key={`p-${idx}`} className="m-0">
              {renderInline(rawLines[idx])}
            </p>
          );
          idx += 1;
        }
        return (
          <div key={i} className="space-y-1">
            {nodes}
          </div>
        );
      })}
    </div>
  );
};
