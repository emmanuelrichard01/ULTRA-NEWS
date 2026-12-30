"use client";

import Link from 'next/link';
import { Fragment, useMemo } from 'react';

import { normalizeCitationBrackets, parseAnswerBlocks } from './formatters';
import type { Citation } from './types';

function renderInline(
  text: string,
  keyPrefix: string,
  citations: Map<number, Citation>,
  onCite: (n: number | null, cite?: Citation, el?: HTMLElement | null) => void,
  activeCite: number | null,
  onCiteClick?: () => void
) {
  const normalized = normalizeCitationBrackets(text).replace(
    /\s*(\[\d+(?:\s*,\s*\d+)*\])\s*([,.;:!?])/g,
    '$1$2'
  );
  return normalized
    .split(/(\*\*[^*]+\*\*|_[^_\s][^_]*_|`[^`]+`|\[\d+(?:\s*,\s*\d+)*\])/g)
    .map((part, i) => {
      const key = `${keyPrefix}-${i}`;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={key} className="font-semibold text-[var(--foreground)]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
        return (
          <em key={key} className="text-[var(--foreground-muted)]">
            {part.slice(1, -1)}
          </em>
        );
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={key}
            className="font-data rounded bg-[var(--surface-sunken)] px-1 py-0.5 text-[0.88em] text-[var(--foreground)]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      const citeMatch = part.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
      if (citeMatch) {
        const numbers = citeMatch[1].split(',').map((n) => Number(n.trim()));
        return (
          <Fragment key={key}>
            {numbers.map((n) => {
              const cite = citations.get(n);
              if (!cite) return null;
              return (
                <Link
                  key={n}
                  href={`/story/${cite.slug}`}
                  onClick={onCiteClick}
                  className="cite-chip"
                  data-active={activeCite === n}
                  onMouseEnter={(e) => onCite(n, cite, e.currentTarget)}
                  onMouseLeave={() => onCite(null)}
                  onFocus={(e) => onCite(n, cite, e.currentTarget)}
                  onBlur={() => onCite(null)}
                  aria-label={`Source ${n}: ${cite.title}`}
                >
                  {n}
                </Link>
              );
            })}
          </Fragment>
        );
      }
      return <span key={key}>{part}</span>;
    });
}

export default function AnswerBody({
  text,
  citations,
  streaming,
  onCite,
  activeCite,
  onCiteClick,
  compact = false,
}: {
  text: string;
  citations: Citation[];
  streaming: boolean;
  onCite: (n: number | null, cite?: Citation, el?: HTMLElement | null) => void;
  activeCite: number | null;
  onCiteClick?: () => void;
  compact?: boolean;
}) {
  const byNumber = useMemo(() => new Map(citations.map((c) => [c.n, c])), [citations]);
  const blocks = useMemo(() => parseAnswerBlocks(text), [text]);

  return (
    <div
      className={`${compact ? 'space-y-2.5 text-[14px] leading-[1.62]' : 'space-y-3.5 text-[15px] leading-[1.7] sm:text-[15.5px]'} min-w-0 text-[var(--foreground)]`}
    >
      {blocks.map((block, bi) => {
        const isLast = bi === blocks.length - 1;
        if (block.kind === 'h') {
          return (
            <h4
              key={bi}
              className="font-data pt-1.5 text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-muted)]"
            >
              {renderInline(block.text, `h-${bi}`, byNumber, onCite, activeCite, onCiteClick)}
            </h4>
          );
        }
        if (block.kind === 'quote') {
          return (
            <blockquote
              key={bi}
              className={`border-l-2 border-[var(--border-strong)] pl-3.5 text-[var(--foreground-muted)] ${streaming && isLast ? 'stream-caret' : ''}`}
            >
              {renderInline(block.text, `q-${bi}`, byNumber, onCite, activeCite, onCiteClick)}
            </blockquote>
          );
        }
        if (block.kind === 'table') {
          return (
            <div
              key={bi}
              data-scroll-lock="true"
              className="overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface-elevated)]"
            >
              <table className="w-full min-w-[420px] border-collapse text-left text-[13px] leading-snug">
                <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
                  <tr>
                    {block.headers.map((h, hi) => (
                      <th
                        key={hi}
                        className="font-data px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-muted)]"
                      >
                        {renderInline(h, `th-${bi}-${hi}`, byNumber, onCite, activeCite, onCiteClick)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          className={`px-3 py-2 align-top ${ci === 0 ? 'font-medium text-[var(--foreground)]' : 'text-[var(--foreground-muted)]'}`}
                        >
                          {renderInline(cell, `td-${bi}-${ri}-${ci}`, byNumber, onCite, activeCite, onCiteClick)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.kind === 'ul') {
          return (
            <ul key={bi} className="space-y-2">
              {block.lines.map((line, li) => (
                <li key={li} className="flex gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-[0.68em] h-1 w-1 shrink-0 rounded-full bg-[var(--foreground-subtle)]"
                  />
                  <span
                    className={`min-w-0 flex-1 ${streaming && isLast && li === block.lines.length - 1 ? 'stream-caret' : ''}`}
                  >
                    {renderInline(line, `${bi}-${li}`, byNumber, onCite, activeCite, onCiteClick)}
                  </span>
                </li>
              ))}
            </ul>
          );
        }
        if (block.kind === 'ol') {
          return (
            <ol key={bi} className="space-y-2.5 border-l border-[var(--border)] pl-4">
              {block.lines.map((line, li) => (
                <li key={li} className="relative flex gap-2.5">
                  <span className="font-data mt-[0.22em] shrink-0 text-[11px] font-semibold tabular-nums text-[var(--accent)]">
                    {String(li + 1).padStart(2, '0')}
                  </span>
                  <span
                    className={`min-w-0 flex-1 ${streaming && isLast && li === block.lines.length - 1 ? 'stream-caret' : ''}`}
                  >
                    {renderInline(line, `ol-${bi}-${li}`, byNumber, onCite, activeCite, onCiteClick)}
                  </span>
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={bi} className={streaming && isLast ? 'stream-caret' : ''}>
            {renderInline(block.text, String(bi), byNumber, onCite, activeCite, onCiteClick)}
          </p>
        );
      })}
      {blocks.length === 0 && streaming && <p className="stream-caret" aria-hidden="true" />}
    </div>
  );
}
