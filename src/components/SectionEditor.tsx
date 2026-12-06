/**
 * Rich section editor (contenteditable) with:
 *  - + Sisipkan Sitasi / "@" trigger → dual-button picker (Naratif | Kurung)
 *  - docked <cite> action bar (CiteActionBar)
 *  - Σ KaTeX keypad (inline nowrap / numbered display equations)
 *  - Tabel, Gambar (Canvas compression), Teks Arab (RTL), Transkrip P:/N:
 *  - Pembimbing mode: read-only + stabilo <mark data-rev-id> with Komentar Revisi
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RevisionComment, SectionNode, SectionStatus } from '../types/kti';
import { editorLabel, useProject } from '../state/ProjectContext';
import { addAttachment, addRevision, setSectionStatus, setSectionTitle, updateSectionContent } from '../state/projectOps';
import { formatInTextCitation, type CiteMode } from '../utils/citationEngine';
import {
  blockMathHtml,
  countElementStats,
  countHtmlStats,
  dehydrate,
  hydrate,
  hydrateMathElement,
  nowIso,
  parseInert,
  sanitizeHtml,
  sanitizePastedParagraphs,
  toRomanUpper,
  uid,
} from '../utils/html';
import { applyNumbering, figureHtml, numberingStartFor, tableHtml } from '../utils/numbering';
import { babNumber, maxBab, rootOf, sectionKind, sectionLabel, visibleSections } from '../utils/tree';
import {
  closestIn,
  insertBlocks,
  insertInline,
  insertSanitizedPaste,
  removeAtTrigger,
  restoreRange,
  selectionRangeIn,
  tableAddCol,
  tableAddRow,
  tableDeleteRow,
  wrapRangeInMarks,
} from '../editor/editorDom';
import CiteActionBar from './CiteActionBar';
import CitationPicker from './CitationPicker';
import MathKeypad from './MathKeypad';
import { ArabicDialog, FigureDialog, TableDialog, TranscriptDialog } from './BlockDialogs';
import { Button, Field, IconButton, Modal, STATUS_META, StatusPill, inputCls, useToast } from './ui';

type DialogKind = 'table' | 'figure' | 'arabic' | 'transcript' | null;

interface MathState {
  tex: string;
  display: boolean;
  editing: boolean;
  target?: HTMLElement;
}

const STUDENT_STATUSES: SectionStatus[] = ['DRAF', 'MENUNGGU_REVIEW'];
const ALL_STATUSES: SectionStatus[] = ['DRAF', 'MENUNGGU_REVIEW', 'REVISI', 'DISETUJUI'];

const normalize = (html: string) => parseInert(html).innerHTML;

export default function SectionEditor({
  section,
  focusRev,
  onOpenLibrary,
  onOpenRevisions,
}: {
  section: SectionNode;
  focusRev: { id: string; nonce: number } | null;
  onOpenLibrary: () => void;
  onOpenRevisions: (revId?: string) => void;
}) {
  const { project, update, resolvedRole, epoch } = useProject();
  const toast = useToast();
  const canEdit = resolvedRole.canEditContent;
  const canReview = resolvedRole.canReview;
  const isDualRole = canEdit && canReview;
  const [coordMode, setCoordMode] = useState<'edit' | 'review'>('edit');
  const isReviewMode = canReview && (!canEdit || coordMode === 'review');
  const readOnly = !canEdit || isReviewMode;

  const editorRef = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const lastCommitted = useRef('');
  const timer = useRef<number | undefined>(undefined);
  const sectionIdRef = useRef(section.id);
  const projectRef = useRef(project);
  projectRef.current = project;
  const fromAt = useRef(false);
  const stabiloRange = useRef<Range | null>(null);

  const [picker, setPicker] = useState(false);
  const [math, setMath] = useState<MathState | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [tableCell, setTableCell] = useState<HTMLElement | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<HTMLElement | null>(null);
  const [stabiloText, setStabiloText] = useState<string | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [stats, setStats] = useState({ words: 0, chars: 0 });

  /* ---------------- commit / load ---------------- */

  const refreshEmpty = () => {
    const ed = editorRef.current;
    if (!ed) return;
    const empty = !(ed.textContent || '').trim() && !ed.querySelector('img, table, figure, .katex-inline, .katex-block, blockquote, .transcript-line');
    ed.classList.toggle('is-empty', empty);
    const next = countElementStats(ed);
    setStats((prev) => (prev.words === next.words && prev.chars === next.chars ? prev : next));
  };

  const commit = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const ed = editorRef.current;
    if (!ed) return;
    const id = sectionIdRef.current;
    applyNumbering(ed, numberingStartFor(projectRef.current, id), !readOnly);
    const html = dehydrate(ed);
    if (html === lastCommitted.current) return;
    lastCommitted.current = html;
    update((p) => updateSectionContent(p, id, html, editorLabel(resolvedRole)));
  }, [update, resolvedRole, readOnly]);

  const scheduleCommit = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(commit, 400);
  }, [commit]);

  const load = useCallback(
    (html: string) => {
      const ed = editorRef.current;
      if (!ed) return;
      const p = projectRef.current;
      ed.innerHTML = sanitizeHtml(html) || (readOnly ? '' : '<p><br></p>');
      hydrate(ed, { attachments: p.attachments, revisions: p.revisions, editable: !readOnly });
      lastCommitted.current = html;
      setSelectedBlock(null);
      setTableCell(null);
      refreshEmpty();
    },
    [readOnly],
  );

  useLayoutEffect(() => {
    sectionIdRef.current = section.id;
    load(section.contentHtml);
    return () => {
      if (timer.current !== undefined) commit();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.id, epoch, readOnly]);

  // External changes (e.g. comment deleted → mark unwrapped) reload the editor.
  useEffect(() => {
    if (timer.current !== undefined) return;
    if (section.contentHtml !== lastCommitted.current && normalize(section.contentHtml) !== normalize(lastCommitted.current)) {
      load(section.contentHtml);
    }
  }, [section.contentHtml, load]);

  // Keep stabilo resolved-state and missing-citation styling in sync without reloading.
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    const resolved = new Set(project.revisions.filter((r) => r.resolved).map((r) => r.id));
    ed.querySelectorAll('mark[data-rev-id]').forEach((m) => m.classList.toggle('rev-resolved', resolved.has(m.getAttribute('data-rev-id') || '')));
    const refIds = new Set(project.references.map((r) => r.id));
    ed.querySelectorAll('cite[data-ref-id]').forEach((c) => c.classList.toggle('cite-missing', !refIds.has(c.getAttribute('data-ref-id') || '')));
  }, [project.revisions, project.references, section.id, epoch]);

  // Scroll to + flash a revision mark when requested from the Komentar drawer.
  useEffect(() => {
    if (!focusRev) return;
    const t = window.setTimeout(() => {
      const marks = editorRef.current?.querySelectorAll<HTMLElement>(`mark[data-rev-id="${CSS.escape(focusRev.id)}"]`);
      if (!marks?.length) return;
      marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      marks.forEach((m) => m.classList.add('rev-flash'));
      window.setTimeout(() => marks.forEach((m) => m.classList.remove('rev-flash')), 3000);
    }, 120);
    return () => window.clearTimeout(t);
  }, [focusRev]);

  /* ---------------- selection tracking ---------------- */

  useEffect(() => {
    const onSel = () => {
      const ed = editorRef.current;
      if (!ed) return;
      const r = selectionRangeIn(ed);
      if (!r) return;
      savedRange.current = r.cloneRange();
      const cell = closestIn(ed, r.startContainer, 'td, th');
      setTableCell((prev) => (prev === cell ? prev : cell));
      if (isReviewMode) {
        const txt = r.collapsed ? '' : r.toString().trim();
        if (txt) stabiloRange.current = r.cloneRange();
        setStabiloText((prev) => (txt ? txt : commentOpen ? prev : null));
      }
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, [isReviewMode, commentOpen]);

  /* ---------------- editor events ---------------- */

  const onInput = (e: React.FormEvent<HTMLDivElement>) => {
    refreshEmpty();
    scheduleCommit();
    const ne = e.nativeEvent as InputEvent;
    if (ne.data === '@' && !readOnly) {
      const r = editorRef.current && selectionRangeIn(editorRef.current);
      if (r) savedRange.current = r.cloneRange();
      fromAt.current = true;
      setPicker(true);
    }
  };

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const ed = editorRef.current!;
    const target = e.target as Node;
    const mark = closestIn(ed, target, 'mark[data-rev-id]');
    const collapsed = window.getSelection()?.isCollapsed ?? true;
    if (mark && collapsed && (readOnly || !closestIn(ed, target, 'cite'))) {
      onOpenRevisions(mark.getAttribute('data-rev-id') || undefined);
    }
    if (readOnly) return;
    const mathEl = closestIn(ed, target, '.katex-inline, .katex-block');
    if (mathEl) {
      setMath({ tex: mathEl.getAttribute('data-tex') || '', display: mathEl.classList.contains('katex-block'), editing: true, target: mathEl });
      return;
    }
    const fig = closestIn(ed, target, 'figure');
    const inCaption = closestIn(ed, target, 'figcaption');
    selectedBlock?.classList.remove('block-selected');
    if (fig && !inCaption) {
      fig.classList.add('block-selected');
      setSelectedBlock(fig);
    } else setSelectedBlock(null);
  };

  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    e.preventDefault();
    const ed = editorRef.current;
    if (!ed) return;
    const htmlData = e.clipboardData.getData('text/html');
    const plainData = e.clipboardData.getData('text/plain');
    const paragraphs = sanitizePastedParagraphs(htmlData, plainData);
    if (!paragraphs.length) return;
    const range = selectionRangeIn(ed) ?? restoreRange(ed, savedRange.current);
    insertSanitizedPaste(ed, range, paragraphs);
    const nextRange = selectionRangeIn(ed);
    if (nextRange) savedRange.current = nextRange.cloneRange();
    refreshEmpty();
    scheduleCommit();
  };

  const onFocus = () => {
    if (readOnly) return;
    document.execCommand('defaultParagraphSeparator', false, 'p');
    const ed = editorRef.current!;
    if (!ed.innerHTML.trim()) ed.innerHTML = '<p><br></p>';
  };

  const exec = (cmd: string, value?: string) => {
    const ed = editorRef.current;
    if (!ed) return;
    if (!selectionRangeIn(ed)) {
      restoreRange(ed, savedRange.current);
    }
    document.execCommand(cmd, false, value);
    const nextRange = selectionRangeIn(ed);
    if (nextRange) savedRange.current = nextRange.cloneRange();
    refreshEmpty();
    scheduleCommit();
  };

  /* ---------------- insertions ---------------- */

  const openPicker = () => {
    fromAt.current = false;
    setPicker(true);
  };

  const insertCitation = (refId: string, mode: CiteMode) => {
    setPicker(false);
    const ref = project.references.find((r) => r.id === refId);
    const ed = editorRef.current;
    if (!ref || !ed) return;
    const range = restoreRange(ed, savedRange.current);
    if (fromAt.current) {
      removeAtTrigger(range);
      fromAt.current = false;
    }
    const cite = document.createElement('cite');
    cite.setAttribute('data-ref-id', ref.id);
    cite.setAttribute('data-mode', mode);
    cite.textContent = formatInTextCitation(ref, mode);
    insertInline(ed, range, cite);
    refreshEmpty();
    commit();
    toast(`Sitasi ${mode === 'narrative' ? 'Naratif' : 'Kurung'} disisipkan`);
  };

  const submitMath = (tex: string, display: boolean) => {
    const ed = editorRef.current!;
    const editing = math?.editing ? math.target : undefined;
    setMath(null);
    if (editing && editing.isConnected && editing.classList.contains('katex-block') === display) {
      editing.setAttribute('data-tex', tex);
      hydrateMathElement(editing, true);
    } else {
      if (editing?.isConnected) {
        const r = document.createRange();
        r.setStartAfter(editing);
        r.collapse(true);
        savedRange.current = r;
        editing.remove();
      }
      const range = restoreRange(ed, savedRange.current);
      if (display) {
        insertBlocks(ed, range, blockMathHtml(tex)).forEach((n) => hydrateMathElement(n, true));
      } else {
        const span = document.createElement('span');
        span.className = 'katex-inline';
        span.setAttribute('data-tex', tex);
        hydrateMathElement(span, true);
        insertInline(ed, range, span);
      }
    }
    refreshEmpty();
    commit();
  };

  const deleteMath = () => {
    math?.target?.remove();
    setMath(null);
    commit();
  };

  const insertBlockHtml = (html: string, extraAttachments?: Record<string, { id: string; dataUrl: string; caption: string }>) => {
    const ed = editorRef.current!;
    setDialog(null);
    const range = restoreRange(ed, savedRange.current);
    const nodes = insertBlocks(ed, range, html);
    const wrap = document.createElement('div');
    nodes.forEach((n) => {
      const parent = n.parentNode!;
      const next = n.nextSibling;
      wrap.appendChild(n);
      hydrate(wrap, { attachments: { ...projectRef.current.attachments, ...extraAttachments }, editable: true });
      parent.insertBefore(n, next);
    });
    refreshEmpty();
    commit();
  };

  const deleteSelectedBlock = () => {
    if (!selectedBlock) return;
    selectedBlock.remove();
    setSelectedBlock(null);
    commit();
  };

  const tableOp = (op: 'row' | 'col' | 'delrow') => {
    if (!tableCell || !tableCell.isConnected) return;
    if (op === 'row') tableAddRow(tableCell);
    else if (op === 'col') tableAddCol(tableCell);
    else tableDeleteRow(tableCell);
    setTableCell(null);
    commit();
  };

  /* ---------------- stabilo (Pembimbing) ---------------- */

  const saveComment = () => {
    const ed = editorRef.current!;
    const range = stabiloRange.current;
    if (!range || !commentText.trim()) return;
    const revId = uid('rev');
    const text = wrapRangeInMarks(ed, range, revId);
    const rev: RevisionComment = {
      id: revId,
      sectionId: section.id,
      highlightedText: text,
      comment: commentText.trim(),
      reviewerLabel: resolvedRole.displayName,
      reviewerBadge: resolvedRole.badge,
      createdAt: nowIso(),
      resolved: false,
    };
    commit();
    update((p) => addRevision(p, rev));
    setCommentOpen(false);
    setCommentText('');
    setStabiloText(null);
    stabiloRange.current = null;
    toast('Komentar revisi ditambahkan');
  };

  /* ---------------- render ---------------- */

  const root = rootOf(project.sections, section);
  const kind = sectionKind(section);
  const openRevs = project.revisions.filter((r) => r.sectionId === section.id && !r.resolved).length;
  const statuses: SectionStatus[] = canReview ? ALL_STATUSES : canEdit ? STUDENT_STATUSES : [];
  const canRename = kind === 'sub' || kind === 'chapter' || kind === 'lampiran';

  const otherBabWords = useMemo(() => {
    const visible = visibleSections(project);
    let total = 0;
    for (const s of visible) {
      if (s.id === section.id) continue;
      if (babNumber(rootOf(project.sections, s).id) !== null) {
        total += countHtmlStats(s.contentHtml).words;
      }
    }
    return total;
  }, [project, section.id]);

  const activeInBab = babNumber(root.id) !== null;
  const totalBabWords = otherBabWords + (activeInBab ? stats.words : 0);
  const babRangeLabel = `BAB I–${toRomanUpper(maxBab(project))}`;

  const tb = (label: string, content: React.ReactNode, onClick: () => void, extra = '') => (
    <IconButton label={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className={extra}>
      {content}
    </IconButton>
  );

  const modeSwitch = isDualRole && (
    <div
      className="inline-flex shrink-0 whitespace-nowrap p-0.5 rounded-xl bg-paper border border-warm text-[11px] font-semibold"
      role="group"
      aria-label="Mode editor Koordinator KTI"
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setStabiloText(null);
          stabiloRange.current = null;
          setCoordMode('edit');
        }}
        className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg transition ${
          coordMode === 'edit' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'
        }`}
      >
        Edit Naskah
      </button>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (timer.current !== undefined) commit();
          setCoordMode('review');
        }}
        className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg transition ${
          coordMode === 'review' ? 'bg-yellow-400 text-yellow-950' : 'text-ink-muted hover:text-ink'
        }`}
      >
        🖍 Review Stabilo
      </button>
    </div>
  );

  return (
    <div className="bg-paper rounded-2xl border border-warm shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-warm bg-ivory space-y-2">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold tracking-wider uppercase text-coffee truncate">
              {root.id !== section.id ? sectionLabel(root) : kind === 'lampiran' ? 'Lampiran' : 'Bab'}
              {section.level === 4 && <span className="ml-2 normal-case tracking-normal font-semibold text-ink-muted">· Level 4 (tidak masuk Daftar Isi)</span>}
            </div>
            {editingTitle && canRename ? (
              <input
                autoFocus
                defaultValue={section.title}
                className={`${inputCls} mt-1 font-serif font-bold`}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== section.title) update((p) => setSectionTitle(p, section.id, v));
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
              />
            ) : (
              <h2
                className={`text-lg font-bold text-ink font-serif mt-0.5 ${canRename && !readOnly ? 'cursor-text hover:bg-coffee-light/60 rounded px-1 -mx-1' : ''}`}
                title={canRename && !readOnly ? 'Klik untuk mengganti judul' : undefined}
                onClick={() => canRename && !readOnly && setEditingTitle(true)}
              >
                {sectionLabel(section)}
              </h2>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {openRevs > 0 && (
              <button
                type="button"
                onClick={() => onOpenRevisions()}
                className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-yellow-200 text-yellow-900 border border-yellow-400"
              >
                {openRevs} komentar belum selesai
              </button>
            )}
            <StatusPill status={section.status} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {statuses.length > 0 && <span className="text-[11px] text-ink-muted mr-1">Status:</span>}
          {statuses.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => update((p) => setSectionStatus(p, section.id, s, editorLabel(resolvedRole)))}
              className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold transition ${
                section.status === s ? STATUS_META[s].cls + ' ring-2 ring-offset-1 ring-coffee/30' : 'bg-paper border-warm text-ink-muted hover:text-ink'
              }`}
            >
              {STATUS_META[s].label}
            </button>
          ))}
          {section.lastEditedBy && (
            <span className="text-[10.5px] text-ink-muted ml-auto">
              Diubah {section.lastEditedBy} · {new Date(section.updatedAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
            </span>
          )}
        </div>
      </div>

      {/* Toolbar */}
      {!readOnly ? (
        <div className="sticky top-0 z-10 px-3 py-2 bg-ivory/95 backdrop-blur border-b border-warm flex flex-wrap items-center gap-1.5">
          {modeSwitch}
          {isDualRole && <span className="w-px h-6 bg-warm mx-0.5" />}
          <Button variant="primary" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={openPicker} className="!py-2">
            + Sisipkan Sitasi
          </Button>
          <span className="w-px h-6 bg-warm mx-0.5" />
          {tb('Tebal (Ctrl+B)', <b>B</b>, () => exec('bold'))}
          {tb('Miring — istilah asing (Ctrl+I)', <i className="font-serif">I</i>, () => exec('italic'))}
          {tb('Garis bawah (Ctrl+U)', <u>U</u>, () => exec('underline'))}
          {tb('Superskrip', <span>x²</span>, () => exec('superscript'))}
          {tb('Subskrip', <span>x₂</span>, () => exec('subscript'))}
          {tb('Daftar bernomor', <span className="text-xs">1.</span>, () => exec('insertOrderedList'))}
          {tb('Daftar berpoin', <span>•</span>, () => exec('insertUnorderedList'))}
          <span className="w-px h-6 bg-warm mx-0.5" />
          {tb('Σ Rumus matematika (KaTeX)', <span className="font-serif text-base">Σ</span>, () => setMath({ tex: '', display: false, editing: false }), '!px-3')}
          {tb('Sisipkan tabel', <span className="text-xs">Tabel</span>, () => setDialog('table'))}
          {tb('Sisipkan gambar', <span className="text-xs">Gambar</span>, () => setDialog('figure'))}
          {tb('Teks Arab (RTL)', <span style={{ fontFamily: 'Amiri, serif' }}>ع</span>, () => setDialog('arabic'))}
          {tb('Transkrip wawancara P:/N:', <span className="text-xs">P:/N:</span>, () => setDialog('transcript'))}
          {tableCell && (
            <>
              <span className="w-px h-6 bg-warm mx-0.5" />
              {tb('Tambah baris', <span className="text-[11px]">+Baris</span>, () => tableOp('row'))}
              {tb('Tambah kolom', <span className="text-[11px]">+Kolom</span>, () => tableOp('col'))}
              {tb('Hapus baris', <span className="text-[11px]">−Baris</span>, () => tableOp('delrow'))}
            </>
          )}
          {selectedBlock && (
            <Button variant="danger" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={deleteSelectedBlock}>
              Hapus Gambar
            </Button>
          )}
          <span className="hidden md:inline text-[11px] text-ink-muted ml-auto">
            Ketik <kbd className="px-1.5 py-0.5 rounded bg-paper border border-warm font-mono text-ink font-semibold">@</kbd> untuk sitasi cepat
          </span>
        </div>
      ) : isReviewMode ? (
        <div className="sticky top-0 z-10 px-4 py-2.5 bg-yellow-50 border-b border-yellow-300 text-xs text-yellow-900 flex flex-wrap items-center gap-2">
          {modeSwitch}
          <span className="px-2 py-0.5 rounded-full bg-yellow-300 text-yellow-950 font-bold text-[11px]">{resolvedRole.badge}</span>
          <span className="font-semibold">{resolvedRole.displayName}</span>
          <span>— blok teks lalu ketuk “Stabilo + Komentar”. Naskah tidak dapat diubah di mode tinjauan.</span>
          {stabiloText && (
            <Button
              variant="dark"
              size="sm"
              className="ml-auto !bg-yellow-400 !text-yellow-950 hover:!bg-yellow-300"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCommentOpen(true)}
            >
              🖍 Stabilo + Komentar
            </Button>
          )}
        </div>
      ) : (
        <div className="sticky top-0 z-10 px-4 py-2.5 bg-stone-100 border-b border-warm text-xs text-ink-muted flex flex-wrap items-center gap-2">
          <span className="font-bold text-ink">Mode Hanya Baca (Belum Terdaftar)</span>
          <span>— gunakan tombol Gabung Kode di bilah atas untuk masuk sebagai Siswa atau Pembimbing.</span>
        </div>
      )}

      <CiteActionBar editorRef={editorRef} references={project.references} enabled={!readOnly} onChange={scheduleCommit} onToast={toast} />

      {/* Writing surface */}
      <div className="px-4 sm:px-8 py-6 bg-white">
        <div className="mx-auto" style={{ maxWidth: '140mm' }}>
          <div
            ref={editorRef}
            className="kti-doc kti-editor"
            contentEditable={!readOnly}
            suppressContentEditableWarning
            spellCheck={false}
            data-placeholder={
              readOnly
                ? 'Bagian ini belum berisi teks.'
                : kind === 'chapter'
                  ? 'Teks pengantar bab (opsional) — isi utama ditulis di sub-bab…'
                  : 'Mulai tulis paragraf KTI di sini, atau ketik @ untuk menyisipkan sitasi…'
            }
            onInput={onInput}
            onClick={onClick}
            onPaste={onPaste}
            onFocus={onFocus}
            onBlur={() => timer.current !== undefined && commit()}
          />
        </div>
      </div>

      {/* Live word & character counter footer */}
      <div className="px-4 py-2 border-t border-warm bg-ivory/70 text-[11px] text-ink-muted flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span>
            <strong className="text-ink font-semibold">{stats.words.toLocaleString('id-ID')}</strong> Kata
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-ink font-semibold">{stats.chars.toLocaleString('id-ID')}</strong> Karakter
          </span>
        </div>
        <div>
          Total naskah ({babRangeLabel}):{' '}
          <strong className="text-ink font-semibold">{totalBabWords.toLocaleString('id-ID')} kata</strong>
        </div>
      </div>

      <CitationPicker
        open={picker}
        references={project.references}
        onClose={() => setPicker(false)}
        onPick={insertCitation}
        onOpenLibrary={() => {
          setPicker(false);
          onOpenLibrary();
        }}
      />
      <MathKeypad open={!!math} initial={math} onClose={() => setMath(null)} onSubmit={submitMath} onDelete={deleteMath} />
      <TableDialog open={dialog === 'table'} onClose={() => setDialog(null)} onInsert={(c, r, k, h) => insertBlockHtml(tableHtml(c, r, k, h))} />
      <FigureDialog
        open={dialog === 'figure'}
        onClose={() => setDialog(null)}
        onInsert={(img, caption) => {
          const att = { id: uid('att'), dataUrl: img.dataUrl, caption: caption || 'Gambar' };
          update((p) => addAttachment(p, att));
          insertBlockHtml(figureHtml(att.id, caption), { [att.id]: att });
        }}
      />
      <ArabicDialog open={dialog === 'arabic'} onClose={() => setDialog(null)} onInsert={insertBlockHtml} />
      <TranscriptDialog open={dialog === 'transcript'} onClose={() => setDialog(null)} onInsert={insertBlockHtml} />

      <Modal
        open={commentOpen}
        onClose={() => setCommentOpen(false)}
        title="🖍 Komentar Revisi"
        subtitle="Teks yang diblok akan distabilo kuning dan kartu komentar masuk ke laci Komentar Revisi."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCommentOpen(false)}>
              Batal
            </Button>
            <Button variant="primary" disabled={!commentText.trim()} onClick={saveComment}>
              Simpan Komentar
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <blockquote className="text-sm font-serif bg-yellow-100 border-l-4 border-yellow-400 px-3 py-2 rounded line-clamp-4">{stabiloText}</blockquote>
          <Field label="Peninjau (otomatis dari akun aktif)">
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-ivory border border-warm text-xs">
              <span className="px-2 py-0.5 rounded-full font-bold bg-amber-200 text-amber-950">{resolvedRole.badge}</span>
              <span className="font-semibold text-ink">{resolvedRole.displayName}</span>
            </div>
          </Field>
          <Field label="Komentar">
            <textarea autoFocus rows={4} className={inputCls} value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="mis. Tambahkan sitasi pendukung untuk klaim ini." />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
