/**
 * Komentar Revisi drawer — cards attached to stabilo <mark data-rev-id> highlights.
 */
import { useState } from 'react';
import { useProject } from '../state/ProjectContext';
import { deleteRevision, setRevisionResolved } from '../state/projectOps';
import { sectionLabel } from '../utils/tree';
import { Button, Drawer, useToast } from './ui';

type Filter = 'open' | 'done' | 'all';

export default function RevisionDrawer({
  open,
  onClose,
  focusId,
  onGoTo,
}: {
  open: boolean;
  onClose: () => void;
  focusId: string | null;
  onGoTo: (sectionId: string, revId: string) => void;
}) {
  const { project, update, resolvedRole } = useProject();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('open');
  const revs = project.revisions.filter((r) => (filter === 'all' ? true : filter === 'open' ? !r.resolved : r.resolved));
  const openCount = project.revisions.filter((r) => !r.resolved).length;
  const sectionById = new Map(project.sections.map((s) => [s.id, s]));
  const canReview = resolvedRole.canReview;
  const canResolve = resolvedRole.role !== 'UNREGISTERED';

  return (
    <Drawer open={open} onClose={onClose} title="Komentar Revisi" subtitle={`${openCount} belum selesai · ${project.revisions.length - openCount} selesai`}>
      <div className="p-4 space-y-3">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-ivory border border-warm">
          {(
            [
              ['open', 'Belum selesai'],
              ['done', 'Selesai'],
              ['all', 'Semua'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`py-1.5 rounded-lg text-xs font-semibold ${filter === k ? 'bg-paper shadow-sm text-ink' : 'text-ink-muted'}`}
            >
              {l}
            </button>
          ))}
        </div>

        {revs.length === 0 && (
          <div className="py-10 text-center text-xs text-ink-muted">
            {canReview ? 'Belum ada komentar. Blok teks di editor lalu ketuk “Stabilo + Komentar”.' : 'Tidak ada komentar pada filter ini.'}
          </div>
        )}

        {revs.map((r) => {
          const s = sectionById.get(r.sectionId);
          return (
            <article
              key={r.id}
              className={`rounded-2xl border p-3.5 space-y-2 transition ${focusId === r.id ? 'ring-2 ring-amber-400 border-amber-400' : 'border-warm'} ${
                r.resolved ? 'bg-emerald-50/50' : 'bg-paper'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-coffee truncate">{s ? sectionLabel(s) : 'Bagian terhapus'}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${r.resolved ? 'bg-emerald-100 text-emerald-800' : 'bg-yellow-200 text-yellow-900'}`}
                >
                  {r.resolved ? 'Selesai' : 'Belum selesai'}
                </span>
              </div>
              <blockquote className={`text-[13px] font-serif px-2.5 py-1.5 rounded border-l-4 line-clamp-3 ${r.resolved ? 'border-emerald-400 bg-white' : 'border-yellow-400 bg-yellow-100'}`}>
                {r.highlightedText}
              </blockquote>
              <p className="text-sm text-ink whitespace-pre-wrap">{r.comment}</p>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                {r.reviewerBadge && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      r.reviewerBadge === 'Pembimbing 2'
                        ? 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                        : r.reviewerBadge === 'Koordinator KTI'
                          ? 'bg-coffee text-paper'
                          : 'bg-amber-100 text-amber-900 border border-amber-300'
                    }`}
                  >
                    {r.reviewerBadge}
                  </span>
                )}
                <span className="font-semibold text-ink">{r.reviewerLabel}</span>
                <span>· {new Date(r.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {s && (
                  <Button size="sm" onClick={() => onGoTo(r.sectionId, r.id)}>
                    Lihat di naskah
                  </Button>
                )}
                {canResolve &&
                  (!r.resolved ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        update((p) => setRevisionResolved(p, r.id, true));
                        toast('Komentar ditandai selesai');
                      }}
                    >
                      ✓ Tandai selesai
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => update((p) => setRevisionResolved(p, r.id, false))}>
                      Buka lagi
                    </Button>
                  ))}
                {canReview && (
                  <Button
                    size="sm"
                    variant="danger"
                    className="ml-auto"
                    onClick={() => {
                      if (!window.confirm('Hapus komentar dan stabilonya?')) return;
                      update((p) => deleteRevision(p, r.id));
                    }}
                  >
                    Hapus
                  </Button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </Drawer>
  );
}
