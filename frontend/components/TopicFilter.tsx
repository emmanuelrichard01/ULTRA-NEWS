"use client";

import { useEffect, useId, useRef, useState } from 'react';

import { useGlassPointer } from './LiquidGlass';
import { CATEGORY_MAP, topicHue } from '@/lib/types';

/**
 * TopicFilter — nine topics behind one Liquid Glass control.
 *
 * Collapses nine beat filters into a single pill that names its current value
 * ("Topic: All topics") and opens a refractive popover menu on demand.
 */

const TOPICS = Object.entries(CATEGORY_MAP).map(([slug, info]) => ({
  slug,
  displayName: info.displayName,
}));

interface TopicFilterProps {
  active?: string;
  onChange: (slug: string | undefined) => void;
  /** Controls menu horizontal anchor on wider viewports; mobile always anchors left to avoid clipping. */
  align?: 'left' | 'right';
}

export default function TopicFilter({
  active,
  onChange,
  align = 'right',
}: TopicFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const glassPointer = useGlassPointer<HTMLButtonElement>();

  const activeName = active
    ? CATEGORY_MAP[active]?.displayName ?? active
    : 'All topics';

  useEffect(() => {
    if (!isOpen) return;

    const onPointerDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setIsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  const select = (slug: string | undefined) => {
    onChange(slug);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        {...glassPointer}
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-haspopup="menu"
        className={`glass-control text-body-sm flex cursor-pointer items-center gap-2 rounded-[var(--radius-pill)] px-3.5 py-2 ${
          active
            ? 'text-[var(--foreground)]'
            : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
        }`}
      >
        <span className="text-[var(--foreground-subtle)]">Topic</span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          {active && (
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: topicHue(active) }}
            />
          )}
          {activeName}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
          className={`transition-transform duration-200 ease-[var(--ease-out)] ${
            isOpen ? 'rotate-180' : ''
          }`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {isOpen && (
        <div
          id={menuId}
          role="menu"
          className={`glass-dialog animate-popover-in absolute left-0 z-30 mt-2 w-56 origin-top-left rounded-[18px] border border-[var(--glass-border-strong)] p-1.5 ${
            align === 'right'
              ? 'lg:left-auto lg:right-0 lg:origin-top-right'
              : ''
          }`}
        >
          <MenuItem
            label="All topics"
            isActive={!active}
            onSelect={() => select(undefined)}
          />
          <div className="my-1.5 h-px bg-[var(--border)]" />
          {TOPICS.map((topic) => (
            <MenuItem
              key={topic.slug}
              label={topic.displayName}
              dotColor={topicHue(topic.slug)}
              isActive={active === topic.slug}
              onSelect={() => select(topic.slug)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  label,
  dotColor,
  isActive,
  onSelect,
}: {
  label: string;
  dotColor?: string;
  isActive: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={isActive}
      onClick={onSelect}
      className={`text-body-sm flex w-full cursor-pointer items-center justify-between rounded-[10px] px-3 py-2 text-left transition-colors duration-150 ease-[var(--ease-out)] ${
        isActive
          ? 'bg-[var(--surface)] font-medium text-[var(--foreground)]'
          : 'text-[var(--foreground-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--foreground)]'
      }`}
    >
      <span className="inline-flex items-center gap-2">
        {dotColor && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
        )}
        {label}
      </span>
      {isActive && (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
    </button>
  );
}
