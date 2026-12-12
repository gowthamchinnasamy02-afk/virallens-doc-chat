'use client';

import React from 'react';
import type { CitationDTO } from '@virallens/shared';

interface MarkdownRendererProps {
  content: string;
  citations?: CitationDTO[];
  onSelectCitation?: (citation: CitationDTO) => void;
}

function renderInlineText(
  text: string,
  citations: CitationDTO[] | undefined,
  onSelectCitation: ((c: CitationDTO) => void) | undefined,
): React.ReactNode[] {
  // Split around [S#], **bold**, and `code`
  const tokenRegex = /(\[S\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    const citMatch = part.match(/^\[S(\d+)\]$/);
    if (citMatch) {
      const citIndex = Number(citMatch[1]);
      const matched = citations?.find((c) => c.index === citIndex);
      if (matched && onSelectCitation) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectCitation(matched)}
            title={`${matched.documentTitle} (v${matched.versionNumber}, p.${matched.pageStart})`}
            className="mx-0.5 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 transition hover:bg-indigo-100"
          >
            [{citIndex}]
          </button>
        );
      }
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600"
        >
          [{citIndex}]
        </span>
      );
    }

    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[12px] text-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

export function MarkdownRenderer({
  content,
  citations,
  onSelectCitation,
}: MarkdownRendererProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table block
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        if (cur.startsWith('|') && cur.endsWith('|')) {
          tableLines.push(cur);
          i++;
        } else {
          break;
        }
      }

      if (tableLines.length >= 2) {
        const headers = parseTableRow(tableLines[0]!);
        const bodyStart = isSeparatorLine(tableLines[1]!) ? 2 : 1;
        const rows = tableLines.slice(bodyStart).map(parseTableRow);

        elements.push(
          <div
            key={`table-${i}`}
            className="my-2.5 overflow-x-auto rounded-lg border border-slate-200 bg-white"
          >
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50">
                <tr>
                  {headers.map((h, hIdx) => (
                    <th
                      key={hIdx}
                      className="whitespace-nowrap px-3 py-2 font-semibold text-slate-700"
                    >
                      {renderInlineText(h, citations, onSelectCitation)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50/70">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-1.5 text-slate-700">
                        {renderInlineText(row[cIdx] ?? '', citations, onSelectCitation)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }
    }

    // Section prefix [Section: ...]
    const sectionMatch = trimmed.match(/^\[Section:\s*(.+)\]$/);
    if (sectionMatch) {
      elements.push(
        <div
          key={`sec-${i}`}
          className="mb-1.5 inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
        >
          Section: {sectionMatch[1]}
        </div>,
      );
      i++;
      continue;
    }

    // Bullet list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="my-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineText(item, citations, onSelectCitation)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      elements.push(
        <h4 key={`h-${i}`} className="mt-2.5 mb-1 text-sm font-semibold text-slate-900">
          {renderInlineText(headingMatch[2]!, citations, onSelectCitation)}
        </h4>,
      );
      i++;
      continue;
    }

    // Normal paragraph
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = (lines[i] ?? '').trim();
      if (!next || next.startsWith('|') || /^[-*#]\s/.test(next)) break;
      paraLines.push(next);
      i++;
    }
    elements.push(
      <p key={`p-${i}`} className="my-1.5 text-sm leading-relaxed">
        {renderInlineText(paraLines.join(' '), citations, onSelectCitation)}
      </p>,
    );
  }

  return <div className="space-y-1">{elements}</div>;
}
