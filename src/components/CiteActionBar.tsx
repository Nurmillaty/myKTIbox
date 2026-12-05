/**
 * Mobile-safe docked <cite> action bar (ported from reference-prototype.html).
 * Activated via `click`, `touchend` (passive) and document `selectionchange`, so
 * it opens reliably on Android WebViews / iOS where click events can be swallowed.
 * Actions: flip Naratif ↔ Kurung · append ", hlm. " · remove · close.
 * The visible text stays directly editable in place; data-ref-id is preserved.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { CslReference } from '../types/kti';
import { addPageLocator, flipCitationText, formatInTextAuthor, formatInTextCitation, type CiteMode } from '../utils/citationEngine';
import { findCiteFromNode, placeCaretIn } from '../editor/editorDom';

interface Props {
  editorRef: RefObject<HTMLDivElement>;
  references: CslReference[];
  enabled: boolean;
  onChange: () => void;
  onToast: (msg: string) => void;
}

interface ActiveInfo {
  mode: CiteMode;
  ref: CslReference | undefined;
  text: string;
}

export default function CiteActionBar({ editorRef, references, enabled, onChange, onToast }: Props) {
  const activeEl = useRef<HTMLElement | null>(null);
  const [info, setInfo] = useState<ActiveInfo | null>(null);
  const refsRef = useRef(references);
  refsRef.current = references;

  const open = useCallback((cite: HTMLElement) => {
    if (activeEl.current && activeEl.current !== cite) activeEl.current.classList.remove('active-cite');
    activeEl.current = cite;
    cite.classList.add('active-cite');
    const refId = cite.getAttribute('data-ref-id');
    setInfo({
      mode: (cite.getAttribute('data-mode') as CiteMode) || 'narrative',
      ref: refsRef.current.find((r) => r.id === refId),
      text: cite.textContent || '',
    });
  }, []);

  const close = useCallback(() => {
    activeEl.current?.classList.remove('active-cite');
    activeEl.current = null;
    setInfo(null);
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !enabled) return;
    const onClick = (e: Event) => {
      const cite = findCiteFromNode(editor, e.target as Node);
      if (cite) open(cite);
    };
    const onSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const cite = findCiteFromNode(editor, sel.anchorNode);
      if (cite) open(cite);
      else if (activeEl.current && !editor.contains(activeEl.current)) close();
    };
    const onInput = () => {
      // Keep the panel title in sync while the student types inside the citation.
      if (activeEl.current) {
        if (!editor.contains(activeEl.current)) close();
        else setInfo((i) => (i ? { ...i, text: activeEl.current!.textContent || '' } : i));
      }
    };
    editor.addEventListener('click', onClick);
    editor.addEventListener('touchend', onClick, { passive: true });
    editor.addEventListener('input', onInput);
    document.addEventListener('selectionchange', onSelection);
    return () => {
      editor.removeEventListener('click', onClick);
      editor.removeEventListener('touchend', onClick);
      editor.removeEventListener('input', onInput);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, [editorRef, enabled, open, close]);

  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  if (!info || !enabled) return null;
  const nextMode: CiteMode = info.mode === 'narrative' ? 'parenthetical' : 'narrative';
  const preview = info.ref ? formatInTextCitation(info.ref, nextMode) : nextMode === 'narrative' ? 'Naratif' : 'Kurung';

  const flip = () => {
    const el = activeEl.current;
    if (!el) return;
    el.setAttribute('data-mode', nextMode);
    if (info.ref) el.textContent = flipCitationText(info.ref, el.textContent || '', nextMode);
    open(el);
    onChange();
    onToast(`Diubah ke ${nextMode === 'narrative' ? 'Naratif' : 'Kurung'}`);
  };

  const addPage = () => {
    const el = activeEl.current;
    const editor = editorRef.current;
    if (!el || !editor) return;
    const { text, caret } = addPageLocator(el.textContent || '');
    el.textContent = text;
    editor.focus({ preventScroll: true });
    if (el.firstChild) placeCaretIn(el.firstChild, caret);
    open(el);
    onChange();
    onToast('Ketik nomor halaman setelah "hlm."');
  };

  const remove = () => {
    const el = activeEl.current;
    if (!el) return;
    const next = el.nextSibling;
    if (next && next.nodeType === Node.TEXT_NODE && (next as Text).data.startsWith('\u00A0')) {
      (next as Text).data = (next as Text).data.slice(1);
    }
    el.remove();
    close();
    onChange();
    onToast('Sitasi dihapus dari paragraf');
  };

  return (
    <div
      className="sticky top-0 z-20 bg-[#fffbeb] border-b-2 border-amber-500 px-3.5 py-3 shadow-sm"
      role="region"
      aria-label="Pengaturan Sitasi Aktif"
      onMouseDown={(e) => e.preventDefault() /* keep the caret inside the editor */}
    >
      <div className="flex items-start justify-between gap-2 mb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-amber-200 text-amber-900 border border-amber-500/40">
              Sitasi Aktif
            </span>
            <span className="text-[11px] font-semibold text-amber-800">Mode: {info.mode === 'narrative' ? 'Naratif' : 'Kurung'}</span>
            {!info.ref && <span className="text-[11px] font-semibold text-red-700">· Sumber tidak ada di pustaka</span>}
          </div>
          <p className="text-xs font-medium text-ink line-clamp-1 mt-1">
            {info.ref ? `${formatInTextAuthor(info.ref)} (${info.ref.year}) — ${info.ref.title}` : info.text}
          </p>
        </div>
        <button
          type="button"
          onClick={close}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white border border-warm text-ink-muted hover:text-ink shrink-0"
        >
          Tutup
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={flip}
          disabled={!info.ref}
          className="flex-1 min-w-[175px] px-3 py-2.5 rounded-xl text-xs font-bold bg-coffee text-paper hover:bg-coffee-dark active:scale-[0.98] transition text-center disabled:opacity-50"
        >
          ⇄ Ubah ke {preview}
        </button>
        <button
          type="button"
          onClick={addPage}
          className="px-3.5 py-2.5 rounded-xl text-xs font-bold bg-white border border-amber-600 text-amber-800 hover:bg-amber-50 active:scale-[0.98] transition"
        >
          + hlm.
        </button>
        <button
          type="button"
          onClick={remove}
          className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-red-50 border border-red-200 text-red-700 hover:bg-red-100 active:scale-[0.98] transition"
        >
          Hapus
        </button>
      </div>
      <p className="text-[10.5px] text-amber-900/80 mt-2">Teks sitasi bisa diketik langsung (mis. menambah nomor halaman) — sumbernya tetap terhubung.</p>
    </div>
  );
}
