/**
 * Locked document tree navigator with status pills and chapter completion counts.
 */
import { useState } from 'react';
import type { SectionNode } from '../types/kti';
import { useProject } from '../state/ProjectContext';
import { addSub, moveSub, removeSub } from '../state/projectOps';
import {
  allowedChildLevels,
  babNumber,
  chapterProgress,
  childrenOf,
  isAutoSection,
  maxBab,
  sectionKind,
  sectionLabel,
  visibleSections,
} from '../utils/tree';
import { StatusPill, useToast } from './ui';
import { uid } from '../utils/html';

const LEVEL_NAME: Record<2 | 3 | 4, string> = { 2: 'Sub-bab (A.)', 3: 'Sub-sub-bab (1.)', 4: 'Sub-judul L4' };

export default function SectionTree({ selectedId, onSelect }: { selectedId: string; onSelect: (id: string) => void }) {
  const { project, update, resolvedRole } = useProject();
  const toast = useToast();
  const [adding, setAdding] = useState<{ parentId: string; level: 2 | 3 | 4 } | null>(null);
  const [draft, setDraft] = useState('');
  const sections = visibleSections(project);
  const canEdit = resolvedRole.canEditContent;
  const openRevBySection = new Map<string, number>();
  project.revisions.forEach((r) => !r.resolved && openRevBySection.set(r.sectionId, (openRevBySection.get(r.sectionId) || 0) + 1));

  const submitAdd = () => {
    if (!adding || !draft.trim()) {
      setAdding(null);
      return;
    }
    const newId = uid('sec');
    const { parentId, level } = adding;
    const title = draft.trim();
    update((p) => addSub(p, parentId, level, title, newId).project);
    setAdding(null);
    setDraft('');
    window.setTimeout(() => onSelect(newId), 0);
  };

  const row = (s: SectionNode) => {
    const kind = sectionKind(s);
    const selected = s.id === selectedId;
    const isChapter = kind === 'chapter';
    const progress = isChapter ? chapterProgress(project.sections, s.id) : null;
    const levels = canEdit ? allowedChildLevels(project.sections, s) : [];
    const pad = s.level === 1 ? 8 : s.level === 2 ? 20 : s.level === 3 ? 34 : 48;
    const revs = openRevBySection.get(s.id) || 0;
    const siblings = kind === 'sub' ? childrenOf(project.sections, s.parentId) : [];
    const idx = siblings.findIndex((x) => x.id === s.id);

    return (
      <div key={s.id}>
        <div
          className={`group flex items-center gap-1.5 rounded-lg pr-1.5 py-1.5 cursor-pointer transition ${
            selected ? 'bg-coffee text-paper' : 'hover:bg-coffee-light text-ink'
          }`}
          style={{ paddingLeft: pad }}
          onClick={() => onSelect(s.id)}
        >
          {kind === 'sub' && <StatusPill status={s.status} compact />}
          {isAutoSection(s) && <span className="text-[10px] opacity-70">🔒</span>}
          <span
            className={`flex-1 min-w-0 truncate text-[12.5px] ${s.level === 1 ? 'font-semibold' : ''} ${s.level === 4 ? 'italic' : ''}`}
            title={sectionLabel(s)}
          >
            {s.level === 1 && s.prefix ? (
              <>
                <span className="font-bold">{s.prefix}</span> {s.title}
              </>
            ) : (
              sectionLabel(s)
            )}
          </span>
          {revs > 0 && <span className="text-[9.5px] font-bold px-1.5 rounded-full bg-yellow-300 text-yellow-950">{revs}</span>}
          {progress && progress.total > 0 && (
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                selected ? 'bg-paper/20' : progress.approved === progress.total ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-100 text-stone-600'
              }`}
            >
              {progress.approved}/{progress.total} disetujui
            </span>
          )}
          {canEdit && kind === 'sub' && (
            <span className={`flex items-center gap-0.5 ${selected ? '' : 'opacity-0 group-hover:opacity-100'}`}>
              <button
                type="button"
                title="Naikkan"
                disabled={idx <= 0}
                className="w-5 h-5 text-[11px] rounded hover:bg-black/10 disabled:opacity-30"
                onClick={(e) => {
                  e.stopPropagation();
                  update((p) => moveSub(p, s.id, -1));
                }}
              >
                ↑
              </button>
              <button
                type="button"
                title="Turunkan"
                disabled={idx >= siblings.length - 1}
                className="w-5 h-5 text-[11px] rounded hover:bg-black/10 disabled:opacity-30"
                onClick={(e) => {
                  e.stopPropagation();
                  update((p) => moveSub(p, s.id, 1));
                }}
              >
                ↓
              </button>
              {!(resolvedRole.role === 'SISWA' && s.status === 'DISETUJUI') && (
                <button
                  type="button"
                  title="Hapus bagian"
                  className="w-5 h-5 text-[11px] rounded hover:bg-red-500/20"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!window.confirm(`Hapus “${sectionLabel(s)}” beserta isinya?`)) return;
                    update((p) => removeSub(p, s.id));
                    if (selected) onSelect(s.parentId || 'bab-1');
                    toast('Bagian dihapus');
                  }}
                >
                  ✕
                </button>
              )}
            </span>
          )}
        </div>
        {selected && levels.length > 0 && (
          <div className="flex flex-wrap gap-1 py-1" style={{ paddingLeft: pad + 12 }}>
            {levels.map((lv) => (
              <button
                key={lv}
                type="button"
                className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full border border-dashed border-coffee/50 text-coffee hover:bg-coffee-light"
                onClick={() => {
                  setAdding({ parentId: s.id, level: lv });
                  setDraft('');
                }}
              >
                + {LEVEL_NAME[lv]}
              </button>
            ))}
          </div>
        )}
        {adding?.parentId === s.id && (
          <div className="py-1 pr-1" style={{ paddingLeft: pad + 12 }}>
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitAdd();
                if (e.key === 'Escape') setAdding(null);
              }}
              onBlur={submitAdd}
              placeholder={`Judul ${LEVEL_NAME[adding.level]}…`}
              className="w-full px-2 py-1 rounded-md text-xs border border-coffee bg-paper focus:outline-none"
            />
          </div>
        )}
      </div>
    );
  };

  const front = sections.filter((s) => s.zone !== 'BODY_ARABIC');
  const body = sections.filter((s) => s.zone === 'BODY_ARABIC' && !['daftar-pustaka'].includes(s.id) && sectionKind(s) !== 'lampiran');
  const back = sections.filter((s) => s.id === 'daftar-pustaka' || sectionKind(s) === 'lampiran');
  const hidden = project.sections.filter((s) => (babNumber(s.id) ?? 0) > maxBab(project)).length;

  const group = (title: string, items: SectionNode[], note?: string) => (
    <div className="space-y-0.5">
      <div className="px-2 pt-3 pb-1 flex items-center justify-between">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">{title}</span>
        {note && <span className="text-[10px] text-ink-muted">{note}</span>}
      </div>
      {items.map(row)}
    </div>
  );

  return (
    <nav className="px-2 pb-6 select-none" aria-label="Struktur dokumen">
      {group('Halaman Depan', front, 'Romawi i, ii…')}
      {group(
        project.metadata.docKind === 'PROPOSAL' ? 'Isi · Proposal (BAB I–III)' : 'Isi · Laporan (BAB I–V)',
        body,
        'Arab 1, 2…',
      )}
      {hidden > 0 && (
        <p className="px-3 pt-1 text-[10.5px] text-ink-muted">BAB IV–V disembunyikan pada mode Proposal (isi tetap tersimpan).</p>
      )}
      {group('Halaman Akhir', back)}
    </nav>
  );
}
