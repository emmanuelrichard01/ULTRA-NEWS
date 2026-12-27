"use client";

import { useEffect } from 'react';
import { attemptChunkRecovery, isChunkLoadError } from '@/lib/chunkRecovery';

/**
 * Global runtime guard for stale-chunk errors across deployments.
 *
 * Complements app/error.tsx by catching asynchronous dynamic-import failures
 * raised on window before they reach a React error boundary.
 */
export default function ChunkErrorGuard() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (isChunkLoadError(event.error ?? event.message)) {
        attemptChunkRecovery();
      }
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      if (isChunkLoadError(event.reason)) {
        attemptChunkRecovery();
      }
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return null;
}
