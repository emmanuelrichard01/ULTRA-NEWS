"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/**
 * EvidenceLensProvider — sitewide Progressive Epistemic Disclosure.
 *
 * Every visitor starts in `'plain'` mode: intuitive, zero-jargon journalism
 * signals ("84% confirmed · 16% still open", "3 independent desks",
 * "Verified receipt", "Typical wait").
 *
 * Clicking any `Plain | Math` lens pill anywhere in the app smoothly switches
 * every gauge, audit bar, receipt badge, and analytics table into forensic
 * `'math'` mode (Subjective Logic `(b, d, u, K)`, `E = b + 0.5u`, `sha256:`
 * digests, and `P25/P50/P75/P90` quantiles) — persisted in localStorage with
 * zero SSR hydration flash.
 */

export type EvidenceLens = 'plain' | 'math';

const STORAGE_KEY = 'ultranews:evidence-lens:v1';

const listeners = new Set<() => void>();

function readLensSnapshot(): EvidenceLens {
  if (typeof window === 'undefined') return 'plain';
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'math' ? 'math' : 'plain';
  } catch {
    return 'plain';
  }
}

function getServerSnapshot(): EvidenceLens {
  return 'plain';
}

function subscribeLens(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) callback();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

function writeLens(next: EvidenceLens): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode / storage blocked — still notify active subscribers.
  }
  listeners.forEach((cb) => cb());
}

interface EvidenceLensContextValue {
  lens: EvidenceLens;
  isMath: boolean;
  setLens: (next: EvidenceLens) => void;
  toggleLens: () => void;
}

const EvidenceLensContext = createContext<EvidenceLensContextValue>({
  lens: 'plain',
  isMath: false,
  setLens: () => {},
  toggleLens: () => {},
});

export function EvidenceLensProvider({ children }: { children: ReactNode }) {
  const lens = useSyncExternalStore(subscribeLens, readLensSnapshot, getServerSnapshot);

  const setLens = useCallback((next: EvidenceLens) => {
    writeLens(next);
  }, []);

  const toggleLens = useCallback(() => {
    writeLens(readLensSnapshot() === 'math' ? 'plain' : 'math');
  }, []);

  const value = useMemo(
    () => ({ lens, isMath: lens === 'math', setLens, toggleLens }),
    [lens, setLens, toggleLens]
  );

  return (
    <EvidenceLensContext.Provider value={value}>
      {children}
    </EvidenceLensContext.Provider>
  );
}

export function useEvidenceLens(): EvidenceLensContextValue {
  return useContext(EvidenceLensContext);
}

/**
 * Compact segmented `Plain | Math` lens pill that syncs sitewide.
 */
export function EvidenceLensToggle({
  size = 'sm',
  className = '',
}: {
  size?: 'xs' | 'sm';
  className?: string;
}) {
  const { lens, setLens } = useEvidenceLens();

  const pad = size === 'xs' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[10.5px]';

  return (
    <div
      role="group"
      aria-label="Evidence readout mode"
      title="Switch between plain-English summaries and Subjective Logic (b, d, u, K) math"
      className={`inline-flex shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] p-[2px] ${className}`}
    >
      <button
        type="button"
        aria-pressed={lens === 'plain'}
        onClick={() => setLens('plain')}
        className={`font-data cursor-pointer rounded-full font-medium leading-none transition-colors duration-150 ${pad} ${
          lens === 'plain'
            ? 'bg-[var(--surface-elevated)] text-[var(--foreground)] shadow-[var(--shadow-sm)]'
            : 'text-[var(--foreground-subtle)] hover:text-[var(--foreground)]'
        }`}
      >
        Plain
      </button>
      <button
        type="button"
        aria-pressed={lens === 'math'}
        onClick={() => setLens('math')}
        className={`font-data cursor-pointer rounded-full font-medium leading-none transition-colors duration-150 ${pad} ${
          lens === 'math'
            ? 'bg-[var(--inverse)] text-[var(--inverse-foreground)]'
            : 'text-[var(--foreground-subtle)] hover:text-[var(--foreground)]'
        }`}
      >
        Math
      </button>
    </div>
  );
}

/**
 * Accessible tactile `?` info popover for instant, clutter-free explanations.
 * Portaled to `document.body` with viewport-clamped fixed coordinates so
 * sticky rails, scroll containers, or modals NEVER clip the popover.
 */
export function InfoExplainer({
  label,
  title,
  children,
  align = 'right',
  placement = 'below',
  className = '',
}: {
  label: string;
  title: string;
  children: ReactNode;
  align?: 'left' | 'right';
  placement?: 'above' | 'below';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placeAbove: boolean } | null>(
    null
  );
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const computeCoords = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return null;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(288, window.innerWidth - 24);
    const preferredLeft = align === 'left' ? rect.left : rect.right - width;
    const left = Math.max(12, Math.min(preferredLeft, window.innerWidth - width - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = placement === 'above' || (spaceBelow < 180 && rect.top > 180);
    const top = placeAbove ? rect.top - 8 : rect.bottom + 8;
    return { top, left, placeAbove };
  }, [align, placement]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        buttonRef.current &&
        !buttonRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onViewportChange = () => {
      const next = computeCoords();
      if (next) setCoords(next);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, computeCoords]);

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!open) {
      setCoords(computeCoords());
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  return (
    <span className={`relative inline-flex items-center ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-label={label}
        title={label}
        className="font-data inline-flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[10px] font-semibold leading-none text-[var(--foreground-subtle)] transition-colors hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
      >
        ?
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={title}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${Math.min(288, typeof window !== 'undefined' ? window.innerWidth - 24 : 288)}px`,
              transform: coords.placeAbove ? 'translateY(-100%)' : 'none',
            }}
            className="z-[90] rounded-[12px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3.5 text-left shadow-[var(--shadow-lg)] motion-safe:animate-[fade-in_120ms_var(--ease-out)_both]"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <p className="text-[12px] font-semibold text-[var(--foreground)]">{title}</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close explanation"
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[13px] text-[var(--foreground-subtle)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
              >
                ×
              </button>
            </div>
            <div className="space-y-1.5 text-[12px] leading-relaxed text-[var(--foreground-muted)]">
              {children}
            </div>
          </div>,
          document.body
        )}
    </span>
  );
}
