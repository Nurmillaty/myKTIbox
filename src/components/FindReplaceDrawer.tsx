/**
 * Floating non-blocking Find & Replace panel.
 *
 * - Scope: "Bagian ini" (active section) vs "Seluruh naskah" (Kata Pengantar,
 *   Abstrak, BAB I–V + sub-bab, Lampiran).
 * - Uses DOM-safe Text-node traversal (`src/utils/findReplace.ts`) so base64
 *   images, KaTeX, and citations are never corrupted.
 * - Pushes Undo checkpoints via `recordExternalHistoryChange` before replacing.
 * - In read-only / Pembimbing review mode, Find + navigation remain enabled
 *   while Replace controls are hidden.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SectionNode } from '../types/kti';
import { editorLabel, useProject } from '../state/ProjectContext';
import { updateSectionContent } from '../state/projectOps';
import { autoSectionPreviewHtml } from '../compiler/compileDocument';
import { isAutoSection, sectionKind, sectionLabel, visibleSections } from '../utils/tree';
import {
  clearFindHighlight,
  findMatchesInHtml,
  replaceAllInHtml,
  replaceMatchInHtml,
  type FindHighlightTarget,
  type FindOptions,
} from '../utils/findReplace';
import { recordExternalHistoryChange } from '../hooks/useEditorHistory';
import { Button, IconButton, useToast } from './ui';

export type FindScope = 'section' | 'document';

interface ScopedMatch {
  sectionId: string;
  sectionTitle: string;
  indexInSection: number;
  snippet: string;
  isAuto: boolean;
}

const DOCUMENT_KINDS = new Set(['kata-pengantar', 'abstrak', 'chapter', 'sub', 'lampiran']);

export default function FindReplaceDrawer({
  open,
  focusNonce,
  showReplaceInitial,
  activeSectionId,
  readOnly,
  onClose,
  onSelectSection,
  onHighlight,
}: {
  open: boolean;
  focusNonce: number;
  showReplaceInitial?: boolean;
  activeSectionId: string;
  readOnly: boolean;
  onClose: () => void;
  onSelectSection: (sectionId: string) => void;
  onHighlight: (target: FindHighlightTarget | null) => void;
}) {
  const { project, update, resolvedRole, notifyLocalKeystroke } = useProject();
  const toast = useToast();

  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [scope, setScope] = useState<FindScope>('section');
  const [cursor, setCursor] = useState(0);

  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const options: FindOptions = useMemo(() => ({ matchCase, wholeWord }), [matchCase, wholeWord]);

  // Focus search (or replace) input when opened or re-triggered via Ctrl+F / Ctrl+H
  useEffect(() => {
    if (!open) {
      clearFindHighlight();
      onHighlight(null);
      return;
    }
    const t = window.setTimeout(() => {
      if (showReplaceInitial && !readOnly && query && replaceInputRef.current) {
        replaceInputRef.current.focus();
        replaceInputRef.current.select();
      } else if (findInputRef.current) {
        findInputRef.current.focus();
        findInputRef.current.select();
      }
    }, 30);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, focusNonce]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const targetSections: SectionNode[] = useMemo(() => {
    const visible = visibleSections(project);
    if (scope === 'section') {
      const active = visible.find((s) => s.id === activeSectionId);
      return active ? [active] : [];
    }
    return visible.filter((s) => DOCUMENT_KINDS.has(sectionKind(s)));
  }, [project, scope, activeSectionId]);

  const matches: ScopedMatch[] = useMemo(() => {
    if (!open || !query) return [];
    const out: ScopedMatch[] = [];
    for (const sec of targetSections) {
      const auto = isAutoSection(sec);
      const html = auto ? autoSectionPreviewHtml(project, sec, null) : sec.contentHtml;
      if (!html) continue;
      const found = findMatchesInHtml(html, query, options);
      const title = sectionLabel(sec);
      for (const m of found) {
        out.push({
          sectionId: sec.id,
          sectionTitle: title,
          indexInSection: m.indexInSection,
          snippet: m.snippet,
          isAuto: auto,
        });
      }
    }
    return out;
  }, [open, query, targetSections, project, options]);

  // Clamp cursor when match list shrinks
  const safeCursor = matches.length === 0 ? 0 : Math.min(cursor, matches.length - 1);
  const activeMatch = matches.length > 0 ? matches[safeCursor] : null;

  const focusMatch = useCallback(
    (m: ScopedMatch | null) => {
      if (!m) {
        clearFindHighlight();
        onHighlight(null);
        return;
      }
      if (m.sectionId !== activeSectionId) {
        onSelectSection(m.sectionId);
      }
      onHighlight({
        sectionId: m.sectionId,
        query,
        matchIndex: m.indexInSection,
        options,
        nonce: Date.now() + Math.random(),
      });
    },
    [activeSectionId, onSelectSection, onHighlight, query, options],
  );

  // Auto-highlight when query/options/scope/cursor change while open
  useEffect(() => {
    if (!open) return;
    if (!activeMatch) {
      clearFindHighlight();
      onHighlight(null);
      return;
    }
    focusMatch(activeMatch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, matchCase, wholeWord, scope, safeCursor, activeMatch?.sectionId, activeMatch?.indexInSection]);

  const goStep = (dir: -1 | 1) => {
    if (matches.length === 0) return;
    const next = (safeCursor + dir + matches.length) % matches.length;
    setCursor(next);
    focusMatch(matches[next]);
  };

  const handleReplaceCurrent = () => {
    if (readOnly || !activeMatch || !query) return;
    if (activeMatch.isAuto) {
      toast('Bagian otomatis (Kata Pengantar) tidak dapat diganti langsung — ubah lewat Identitas Penelitian.');
      return;
    }
    const sec = project.sections.find((s) => s.id === activeMatch.sectionId);
    if (!sec) return;
    if (resolvedRole.role === 'SISWA' && sec.status === 'DISETUJUI') {
      toast('Bagian yang sudah Disetujui terkunci dan tidak dapat diubah.');
      return;
    }
    const beforeHtml = sec.contentHtml;
    const res = replaceMatchInHtml(beforeHtml, query, replacement, activeMatch.indexInSection, options);
    if (!res.replaced) return;

    recordExternalHistoryChange(sec.id, beforeHtml, res.html);
    notifyLocalKeystroke(sec.id);
    update((p) => updateSectionContent(p, sec.id, res.html, editorLabel(resolvedRole)));
    toast('1 kecocokan diganti');
  };

  const handleReplaceAll = () => {
    if (readOnly || !query || matches.length === 0) return;
    const editableTargets = targetSections.filter(
      (s) => !isAutoSection(s) && !(resolvedRole.role === 'SISWA' && s.status === 'DISETUJUI'),
    );
    const changes: { id: string; before: string; after: string; count: number }[] = [];
    let totalReplaced = 0;

    for (const sec of editableTargets) {
      if (!sec.contentHtml) continue;
      const res = replaceAllInHtml(sec.contentHtml, query, replacement, options);
      if (res.count > 0 && res.html !== sec.contentHtml) {
        changes.push({ id: sec.id, before: sec.contentHtml, after: res.html, count: res.count });
        totalReplaced += res.count;
      }
    }

    if (totalReplaced === 0) {
      toast('Tidak ada teks yang dapat diganti pada bagian yang bisa diedit.');
      return;
    }

    // Push Undo checkpoint for every affected section before applying
    for (const ch of changes) {
      recordExternalHistoryChange(ch.id, ch.before, ch.after);
      notifyLocalKeystroke(ch.id);
    }

    const label = editorLabel(resolvedRole);
    update((p) => {
      let next = p;
      for (const ch of changes) {
        next = updateSectionContent(next, ch.id, ch.after, label);
      }
      return next;
    });

    setCursor(0);
    toast(
      changes.length > 1
        ? `${totalReplaced} kecocokan diganti di ${changes.length} bagian`
        : `${totalReplaced} kecocokan diganti`,
    );
  };

  if (!open) return null;

  const editableMatchCount = matches.filter((m) => !m.isAuto).length;

  return (
    <div
      role="region"
      aria-label="Cari dan Ganti"
      className="no-print fixed top-[68px] right-3 sm:right-4 z-40 w-[340px] sm:w-[390px] max-w-[calc(100vw-1.5rem)] rounded-2xl bg-paper border border-warm shadow-2xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-2 bg-ivory border-b border-warm flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-ink">{readOnly ? '🔍 Cari di Naskah' : '🔍 Cari & Ganti'}</span>
          {query && (
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-coffee-light text-coffee whitespace-nowrap">
              {matches.length > 0 ? `${safeCursor + 1} dari ${matches.length} ditemukan` : '0 ditemukan'}
            </span>
          )}
        </div>
        <IconButton label="Tutup (Esc)" onClick={onClose} className="!min-w-7 !h-7 !px-1.5 !text-xs">
          ✕
        </IconButton>
      </div>

      <div className="p-3 space-y-2.5 text-xs">
        {/* Scope & options */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="inline-flex p-0.5 rounded-xl bg-ivory border border-warm text-[11px] font-semibold" role="group" aria-label="Cakupan pencarian">
            <button
              type="button"
              onClick={() => {
                setScope('section');
                setCursor(0);
              }}
              className={`px-2.5 py-1 rounded-lg transition ${scope === 'section' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'}`}
            >
              Bagian ini
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('document');
                setCursor(0);
              }}
              className={`px-2.5 py-1 rounded-lg transition ${scope === 'document' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'}`}
            >
              Seluruh naskah
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setMatchCase((v) => !v);
                setCursor(0);
              }}
              aria-pressed={matchCase}
              title="Cocokkan huruf besar/kecil (Match Case)"
              className={`px-2 py-1 rounded-lg border text-[11px] font-bold transition ${
                matchCase ? 'bg-coffee text-paper border-coffee' : 'bg-paper border-warm text-ink-muted hover:text-ink'
              }`}
            >
              Aa
            </button>
            <button
              type="button"
              onClick={() => {
                setWholeWord((v) => !v);
                setCursor(0);
              }}
              aria-pressed={wholeWord}
              title="Cocokkan kata utuh (Whole Word)"
              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                wholeWord ? 'bg-coffee text-paper border-coffee' : 'bg-paper border-warm text-ink-muted hover:text-ink'
              }`}
            >
              Kata utuh
            </button>
          </div>
        </div>

        {/* Find input + prev/next */}
        <div className="flex items-center gap-1.5">
          <input
            ref={findInputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                goStep(e.shiftKey ? -1 : 1);
              }
            }}
            placeholder="Cari kata atau frasa…"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl text-xs bg-white border border-warm text-ink placeholder-[#8c7b6e] focus:outline-none focus:border-coffee focus:ring-2 focus:ring-coffee/15"
          />
          <Button size="sm" variant="secondary" disabled={matches.length === 0} onClick={() => goStep(-1)} title="Sebelumnya (Shift+Enter)">
            ↑ Sebelumnya
          </Button>
          <Button size="sm" variant="secondary" disabled={matches.length === 0} onClick={() => goStep(1)} title="Berikutnya (Enter)">
            ↓ Berikutnya
          </Button>
        </div>

        {/* Active match location hint */}
        {activeMatch && (
          <div className="px-2.5 py-1.5 rounded-xl bg-ivory/80 border border-warm/80 text-[11px] text-ink-muted space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink truncate">{activeMatch.sectionTitle}</span>
              {activeMatch.isAuto && (
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-coffee-light text-coffee text-[10px] font-semibold">Otomatis</span>
              )}
            </div>
            <div className="truncate font-serif text-[11.5px] text-ink-muted">{activeMatch.snippet}</div>
          </div>
        )}

        {/* Replace controls (hidden in read-only / Pembimbing review mode) */}
        {!readOnly && (
          <div className="pt-1 border-t border-warm/70 space-y-1.5">
            <input
              ref={replaceInputRef}
              type="text"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleReplaceCurrent();
                }
              }}
              placeholder="Ganti dengan…"
              className="w-full px-2.5 py-1.5 rounded-xl text-xs bg-white border border-warm text-ink placeholder-[#8c7b6e] focus:outline-none focus:border-coffee focus:ring-2 focus:ring-coffee/15"
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                disabled={!activeMatch || activeMatch.isAuto}
                onClick={handleReplaceCurrent}
              >
                Ganti
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={editableMatchCount === 0}
                onClick={handleReplaceAll}
              >
                Ganti Semua{editableMatchCount > 0 ? ` (${editableMatchCount})` : ''}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
