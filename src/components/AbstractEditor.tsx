/**
 * ABSTRAK editor — enforces "one single-spaced paragraph + bold Kata Kunci line".
 * Stored as: <p class="abstrak-text">…</p><p class="kata-kunci"><strong>Kata Kunci:</strong> …</p>
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SectionNode } from '../types/kti';
import { editorLabel, useProject } from '../state/ProjectContext';
import { setSectionStatus, updateSectionContent } from '../state/projectOps';
import { cleanPastedPlainText, escapeHtml, parseInert, sanitizePastedParagraphs, stripTags } from '../utils/html';
import { useEditorHistory } from '../hooks/useEditorHistory';
import { highlightMatchInElement, type FindHighlightTarget } from '../utils/findReplace';
import { Field, IconButton, STATUS_META, StatusPill, inputCls } from './ui';

function parse(html: string): { text: string; keywords: string } {
  const body = parseInert(html || '');
  const p = body.querySelector('.abstrak-text');
  const kw = body.querySelector('.kata-kunci');
  return {
    text: (p ? p.textContent : body.textContent)?.trim() || '',
    keywords: (kw?.textContent || '').replace(/^\s*Kata Kunci\s*:\s*/i, '').trim(),
  };
}

function serializeAbstract(text: string, keywords: string): string {
  const oneParagraph = text.replace(/\s*\n+\s*/g, ' ').trim();
  return `<p class="abstrak-text">${escapeHtml(oneParagraph)}</p><p class="kata-kunci"><strong>Kata Kunci:</strong> ${escapeHtml(keywords.trim())}</p>`;
}

export default function AbstractEditor({
  section,
  findTarget,
  onOpenFind,
}: {
  section: SectionNode;
  findTarget?: FindHighlightTarget | null;
  onOpenFind?: () => void;
}) {
  const { project, update, resolvedRole, notifyLocalKeystroke, setActiveEditingSection } = useProject();
  const initial = useMemo(() => parse(section.contentHtml), [section.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState(initial.text);
  const [keywords, setKeywords] = useState(initial.keywords);
  const textRef = useRef(text);
  textRef.current = text;
  const keywordsRef = useRef(keywords);
  keywordsRef.current = keywords;
  const lastCommittedRef = useRef(section.contentHtml);
  const timerRef = useRef<number | undefined>(undefined);
  const previewRef = useRef<HTMLDivElement>(null);

  const canEdit = resolvedRole.canEditContent;
  const canReview = resolvedRole.canReview;
  const isLockedByApproval = resolvedRole.role === 'SISWA' && section.status === 'DISETUJUI';
  const readOnly = !canEdit || isLockedByApproval;
  const history = useEditorHistory(section.id);

  // Initialize history baseline on mount / section switch
  useEffect(() => {
    const initialHtml = serializeAbstract(initial.text, initial.keywords);
    lastCommittedRef.current = section.contentHtml || initialHtml;
    history.syncBaseline(section.contentHtml || initialHtml);
    return () => {
      window.clearTimeout(timerRef.current);
      setActiveEditingSection(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.id]);

  // Sync external updates (e.g. Find & Replace or remote snapshot) into local fields
  useEffect(() => {
    if (timerRef.current !== undefined) return;
    if (section.contentHtml !== lastCommittedRef.current) {
      const parsed = parse(section.contentHtml);
      setText(parsed.text);
      setKeywords(parsed.keywords);
      lastCommittedRef.current = section.contentHtml;
      history.syncBaseline(section.contentHtml);
    }
  }, [section.contentHtml, history.syncBaseline]);

  // Highlight active Find & Replace match inside the rendered preview box
  useEffect(() => {
    if (!findTarget || findTarget.sectionId !== section.id) return;
    const t = window.setTimeout(() => {
      if (!previewRef.current) return;
      highlightMatchInElement(previewRef.current, findTarget.query, findTarget.matchIndex, findTarget.options);
    }, 60);
    return () => window.clearTimeout(t);
  }, [findTarget, section.id]);

  const scheduleSave = useCallback(
    (nextText: string, nextKeywords: string) => {
      if (readOnly) return;
      notifyLocalKeystroke(section.id);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        const html = serializeAbstract(nextText, nextKeywords);
        if (html === lastCommittedRef.current) return;
        lastCommittedRef.current = html;
        notifyLocalKeystroke(section.id);
        update((p) => updateSectionContent(p, section.id, html, editorLabel(resolvedRole)));
      }, 400);
    },
    [readOnly, notifyLocalKeystroke, section.id, update, resolvedRole],
  );

  const commitImmediately = useCallback(
    (html: string) => {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
      lastCommittedRef.current = html;
      notifyLocalKeystroke(section.id);
      update((p) => updateSectionContent(p, section.id, html, editorLabel(resolvedRole)));
    },
    [notifyLocalKeystroke, section.id, update, resolvedRole],
  );

  const handleTextChange = (next: string) => {
    setText(next);
    scheduleSave(next, keywordsRef.current);
    history.scheduleCheckpoint(() => serializeAbstract(textRef.current, keywordsRef.current));
  };

  const handleKeywordsChange = (next: string) => {
    setKeywords(next);
    scheduleSave(textRef.current, next);
    history.scheduleCheckpoint(() => serializeAbstract(textRef.current, keywordsRef.current));
  };

  const handleUndo = useCallback(() => {
    if (readOnly) return;
    const currentHtml = serializeAbstract(textRef.current, keywordsRef.current);
    const prev = history.undo(currentHtml);
    if (prev === null) return;
    const parsed = parse(prev);
    setText(parsed.text);
    setKeywords(parsed.keywords);
    commitImmediately(prev);
  }, [readOnly, history, commitImmediately]);

  const handleRedo = useCallback(() => {
    if (readOnly) return;
    const currentHtml = serializeAbstract(textRef.current, keywordsRef.current);
    const next = history.redo(currentHtml);
    if (next === null) return;
    const parsed = parse(next);
    setText(parsed.text);
    setKeywords(parsed.keywords);
    commitImmediately(next);
  }, [readOnly, history, commitImmediately]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      handleUndo();
    } else if ((key === 'y' && !e.shiftKey) || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      handleRedo();
    }
  };

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const overLimit = words > 500;
  const kwCount = keywords.split(/[,;]/).filter((k) => k.trim()).length;

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    const htmlData = e.clipboardData.getData('text/html');
    const plainData = e.clipboardData.getData('text/plain');
    const cleaned = htmlData && htmlData.trim()
      ? sanitizePastedParagraphs(htmlData, plainData).map((p) => stripTags(p)).join(' ')
      : cleanPastedPlainText(plainData).join(' ');
    const normalized = cleaned.replace(/\s+/g, ' ').trim();
    if (!normalized) return;
    const ta = e.currentTarget;
    const start = ta.selectionStart ?? text.length;
    const end = ta.selectionEnd ?? text.length;
    const beforeHtml = serializeAbstract(text, keywords);
    history.checkpointBeforeMutation(beforeHtml);
    const next = `${text.slice(0, start)}${normalized}${text.slice(end)}`;
    setText(next);
    const afterHtml = serializeAbstract(next, keywords);
    history.commitSnapshot(afterHtml);
    scheduleSave(next, keywords);
    window.requestAnimationFrame(() => {
      const pos = start + normalized.length;
      ta.setSelectionRange(pos, pos);
    });
  };
  const statuses = canReview
    ? (['DRAF', 'MENUNGGU_REVIEW', 'REVISI', 'DISETUJUI'] as const)
    : canEdit && !isLockedByApproval
      ? (['DRAF', 'MENUNGGU_REVIEW'] as const)
      : ([] as const);

  return (
    <div
      className="bg-paper rounded-2xl border border-warm shadow-sm overflow-hidden"
      onKeyDown={handleKeyDown}
    >
      <div className="px-4 py-3 border-b border-warm bg-ivory flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-coffee">Halaman Depan · Romawi</div>
          <h2 className="text-lg font-bold font-serif">ABSTRAK</h2>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {statuses.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => update((p) => setSectionStatus(p, section.id, s, editorLabel(resolvedRole)))}
              className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${section.status === s ? STATUS_META[s].cls : 'bg-paper border-warm text-ink-muted'}`}
            >
              {STATUS_META[s].label}
            </button>
          ))}
          <StatusPill status={section.status} />
        </div>
      </div>

      {isLockedByApproval && (
        <div className="px-4 py-2.5 bg-emerald-50 border-b border-emerald-300 text-xs text-emerald-900 flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[11px] shrink-0">
            🔒 Disetujui
          </span>
          <span className="font-medium">
            Bagian ini telah Disetujui oleh Pembimbing. Hubungi pembimbing untuk mengubah status ke Revisi jika diperlukan perubahan.
          </span>
        </div>
      )}

      {/* Undo / Redo & Find toolbar */}
      {(!readOnly || onOpenFind) && (
        <div className="px-3 py-2 bg-ivory/90 border-b border-warm flex flex-wrap items-center gap-1.5">
          {!readOnly && (
            <>
              <IconButton
                label="Urungkan (Ctrl+Z)"
                disabled={!history.canUndo}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleUndo}
                className="disabled:pointer-events-none"
              >
                <span aria-hidden="true">↶</span>
              </IconButton>
              <IconButton
                label="Ulangi (Ctrl+Y / Ctrl+Shift+Z)"
                disabled={!history.canRedo}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleRedo}
                className="disabled:pointer-events-none"
              >
                <span aria-hidden="true">↷</span>
              </IconButton>
              <span className="w-px h-6 bg-warm mx-0.5" />
            </>
          )}
          {onOpenFind && (
            <IconButton label={readOnly ? 'Cari (Ctrl+F)' : 'Cari & Ganti (Ctrl+F)'} onMouseDown={(e) => e.preventDefault()} onClick={onOpenFind}>
              <span className="text-xs">🔍 Cari</span>
            </IconButton>
          )}
          <span className="text-[11px] text-ink-muted ml-auto hidden sm:inline">
            {readOnly ? 'Mode tinjauan (hanya baca)' : 'Ctrl+Z Urungkan · Ctrl+Y Ulangi'}
          </span>
        </div>
      )}

      <div className="p-4 space-y-4">
        <Field label="Ringkasan (satu paragraf, spasi tunggal)" hint={`${words} kata · disarankan 150–250 kata. Baris baru otomatis digabung menjadi satu paragraf.`}>
          <textarea
            rows={10}
            readOnly={readOnly}
            value={text}
            onFocus={() => !readOnly && setActiveEditingSection(section.id)}
            onBlur={() => {
              history.flushPendingCheckpoint(serializeAbstract(textRef.current, keywordsRef.current));
              setActiveEditingSection(null);
            }}
            onChange={(e) => handleTextChange(e.target.value)}
            onPaste={handlePaste}
            className={`${inputCls} font-serif text-[15px] leading-snug text-justify`}
            placeholder="Tuliskan tujuan, metode, hasil, dan kesimpulan penelitian secara ringkas…"
          />
        </Field>
        <Field label="Kata Kunci" hint={`${kwCount} kata kunci · pisahkan dengan koma (3–5 kata kunci).`}>
          <input
            readOnly={readOnly}
            value={keywords}
            onFocus={() => !readOnly && setActiveEditingSection(section.id)}
            onBlur={() => {
              history.flushPendingCheckpoint(serializeAbstract(textRef.current, keywordsRef.current));
              setActiveEditingSection(null);
            }}
            onChange={(e) => handleKeywordsChange(e.target.value)}
            className={inputCls}
            placeholder="tadarus, konsentrasi belajar, madrasah aliyah"
          />
        </Field>
        <div className="rounded-xl border border-warm bg-white p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-ink-muted mb-2">Pratinjau</div>
          <div ref={previewRef} className="kti-doc mx-auto" style={{ maxWidth: '140mm' }}>
            <p className="abstrak-text">{text.replace(/\s*\n+\s*/g, ' ') || <span className="placeholder">Abstrak belum diisi.</span>}</p>
            <p className="kata-kunci">
              <strong>Kata Kunci:</strong> {keywords}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-warm/70">
          <p className="text-[11px] text-ink-muted truncate">Judul: {project.metadata.title}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                overLimit
                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                  : words > 0
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-ivory text-ink-muted border-warm'
              }`}
            >
              {words.toLocaleString('id-ID')} / 500 kata
            </span>
            {overLimit && (
              <span className="text-[11px] text-amber-800 font-medium">
                Melebihi 500 kata — pembimbing akan membantu meringkas saat review
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
