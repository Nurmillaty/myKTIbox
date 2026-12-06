/**
 * Custom per-section Undo/Redo history stack (capped at 50 steps per section).
 *
 * Because contentEditable programmatic mutations (clean paste, citation chips,
 * tables, figures, KaTeX, Find & Replace) clear the browser's native undo stack,
 * we maintain explicit HTML snapshot stacks keyed by sectionId.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_HISTORY_STEPS = 50;
export const TYPING_DEBOUNCE_MS = 600;

interface SectionHistoryEntry {
  past: string[];
  future: string[];
  current: string;
}

const store = new Map<string, SectionHistoryEntry>();
const listeners = new Map<string, Set<() => void>>();

function notify(sectionId: string): void {
  listeners.get(sectionId)?.forEach((fn) => fn());
}

function getOrCreate(sectionId: string, initialHtml = ''): SectionHistoryEntry {
  let entry = store.get(sectionId);
  if (!entry) {
    entry = { past: [], future: [], current: initialHtml };
    store.set(sectionId, entry);
  }
  return entry;
}

function pushPast(entry: SectionHistoryEntry, html: string, maxSteps = MAX_HISTORY_STEPS): void {
  if (entry.past.length > 0 && entry.past[entry.past.length - 1] === html) return;
  entry.past.push(html);
  if (entry.past.length > maxSteps) {
    entry.past.splice(0, entry.past.length - maxSteps);
  }
}

function pushFuture(entry: SectionHistoryEntry, html: string, maxSteps = MAX_HISTORY_STEPS): void {
  if (entry.future.length > 0 && entry.future[entry.future.length - 1] === html) return;
  entry.future.push(html);
  if (entry.future.length > maxSteps) {
    entry.future.splice(0, entry.future.length - maxSteps);
  }
}

/**
 * Push a history checkpoint from outside the active editor (e.g. Find & Replace
 * across sections) so Undo restores the pre-replace HTML for each affected section.
 */
export function recordExternalHistoryChange(
  sectionId: string,
  beforeHtml: string,
  afterHtml: string,
  maxSteps = MAX_HISTORY_STEPS,
): void {
  if (beforeHtml === afterHtml) return;
  const entry = getOrCreate(sectionId, beforeHtml);
  if (entry.current !== beforeHtml) {
    pushPast(entry, entry.current, maxSteps);
  }
  pushPast(entry, beforeHtml, maxSteps);
  entry.future = [];
  entry.current = afterHtml;
  notify(sectionId);
}

/** Clear all per-section undo/redo stacks (e.g. when switching projects). */
export function clearAllEditorHistory(): void {
  const ids = Array.from(store.keys());
  store.clear();
  ids.forEach(notify);
}

export interface EditorHistoryApi {
  canUndo: boolean;
  canRedo: boolean;
  pastLength: number;
  futureLength: number;
  /** Initialize or sync baseline when a section loads or receives an external change. */
  syncBaseline: (html: string) => void;
  /** Record a checkpoint before a programmatic/toolbar mutation so prior typing is preserved. */
  checkpointBeforeMutation: (currentHtml: string) => void;
  /** Commit the resulting HTML immediately after a programmatic/toolbar mutation. */
  commitSnapshot: (nextHtml: string) => void;
  /** Schedule a debounced checkpoint (600ms) after normal typing. */
  scheduleCheckpoint: (getHtml: () => string) => void;
  /** Flush any pending debounced typing checkpoint immediately. */
  flushPendingCheckpoint: (currentHtml?: string) => void;
  /** Cancel pending debounced timer without committing. */
  cancelPendingCheckpoint: () => void;
  /** Pop the previous snapshot (or revert uncommitted typing) and return the HTML to restore. */
  undo: (currentHtml: string) => string | null;
  /** Pop the next snapshot from future and return the HTML to restore. */
  redo: (currentHtml: string) => string | null;
}

export function useEditorHistory(
  sectionId: string,
  options?: { maxSteps?: number; debounceMs?: number },
): EditorHistoryApi {
  const maxSteps = options?.maxSteps ?? MAX_HISTORY_STEPS;
  const debounceMs = options?.debounceMs ?? TYPING_DEBOUNCE_MS;

  const sectionIdRef = useRef(sectionId);
  sectionIdRef.current = sectionId;
  const timerRef = useRef<number | undefined>(undefined);
  const [, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    let set = listeners.get(sectionId);
    if (!set) {
      set = new Set();
      listeners.set(sectionId, set);
    }
    set.add(bump);
    // Sync render immediately when switching sections
    bump();
    return () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
      set?.delete(bump);
      if (set && set.size === 0) listeners.delete(sectionId);
    };
  }, [sectionId]);

  const cancelPendingCheckpoint = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const syncBaseline = useCallback((html: string) => {
    const id = sectionIdRef.current;
    const existing = store.get(id);
    if (!existing) {
      store.set(id, { past: [], future: [], current: html });
    } else {
      existing.current = html;
    }
    notify(id);
  }, []);

  const checkpointBeforeMutation = useCallback(
    (currentHtml: string) => {
      cancelPendingCheckpoint();
      const id = sectionIdRef.current;
      const entry = getOrCreate(id, currentHtml);
      if (currentHtml !== entry.current) {
        pushPast(entry, entry.current, maxSteps);
        entry.future = [];
        entry.current = currentHtml;
        notify(id);
      }
    },
    [cancelPendingCheckpoint, maxSteps],
  );

  const commitSnapshot = useCallback(
    (nextHtml: string) => {
      cancelPendingCheckpoint();
      const id = sectionIdRef.current;
      const entry = getOrCreate(id, nextHtml);
      if (nextHtml === entry.current) return;
      pushPast(entry, entry.current, maxSteps);
      entry.future = [];
      entry.current = nextHtml;
      notify(id);
    },
    [cancelPendingCheckpoint, maxSteps],
  );

  const scheduleCheckpoint = useCallback(
    (getHtml: () => string) => {
      const targetId = sectionIdRef.current;
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        if (sectionIdRef.current !== targetId) return;
        const nextHtml = getHtml();
        const entry = getOrCreate(targetId, nextHtml);
        if (nextHtml === entry.current) return;
        pushPast(entry, entry.current, maxSteps);
        entry.future = [];
        entry.current = nextHtml;
        notify(targetId);
      }, debounceMs);
    },
    [debounceMs, maxSteps],
  );

  const flushPendingCheckpoint = useCallback(
    (currentHtml?: string) => {
      if (timerRef.current === undefined) return;
      cancelPendingCheckpoint();
      if (currentHtml === undefined) return;
      const id = sectionIdRef.current;
      const entry = getOrCreate(id, currentHtml);
      if (currentHtml === entry.current) return;
      pushPast(entry, entry.current, maxSteps);
      entry.future = [];
      entry.current = currentHtml;
      notify(id);
    },
    [cancelPendingCheckpoint, maxSteps],
  );

  const undo = useCallback(
    (currentHtml: string): string | null => {
      cancelPendingCheckpoint();
      const id = sectionIdRef.current;
      const entry = getOrCreate(id, currentHtml);
      // If user typed something before the 600ms debounce fired, revert back to entry.current first
      if (currentHtml !== entry.current) {
        pushFuture(entry, currentHtml, maxSteps);
        notify(id);
        return entry.current;
      }
      if (entry.past.length === 0) return null;
      const prev = entry.past.pop()!;
      pushFuture(entry, currentHtml, maxSteps);
      entry.current = prev;
      notify(id);
      return prev;
    },
    [cancelPendingCheckpoint, maxSteps],
  );

  const redo = useCallback(
    (currentHtml: string): string | null => {
      cancelPendingCheckpoint();
      const id = sectionIdRef.current;
      const entry = getOrCreate(id, currentHtml);
      if (entry.future.length === 0) return null;
      const next = entry.future.pop()!;
      pushPast(entry, currentHtml, maxSteps);
      entry.current = next;
      notify(id);
      return next;
    },
    [cancelPendingCheckpoint, maxSteps],
  );

  const entry = store.get(sectionId);
  const pastLength = entry?.past.length ?? 0;
  const futureLength = entry?.future.length ?? 0;

  return {
    canUndo: pastLength > 0,
    canRedo: futureLength > 0,
    pastLength,
    futureLength,
    syncBaseline,
    checkpointBeforeMutation,
    commitSnapshot,
    scheduleCheckpoint,
    flushPendingCheckpoint,
    cancelPendingCheckpoint,
    undo,
    redo,
  };
}
