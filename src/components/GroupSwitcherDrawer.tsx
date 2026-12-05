/**
 * "Daftar Kelompok KTI" switcher drawer for Coordinators, Advisors, and multi-group Students.
 * Displays each group's title, authors, resolved role badge, and chapter approval progress (X/Y disetujui).
 */
import { useState } from 'react';
import type { KtiProject } from '../types/kti';
import { resolveUserRole } from '../services/storage';
import { useProject } from '../state/ProjectContext';
import { chapterProgress, sectionKind, visibleSections } from '../utils/tree';
import { Button, Drawer } from './ui';

function projectApprovalProgress(project: KtiProject): { approved: number; total: number } {
  const chapters = visibleSections(project).filter((s) => sectionKind(s) === 'chapter');
  let approved = 0;
  let total = 0;
  for (const ch of chapters) {
    const p = chapterProgress(project.sections, ch.id);
    approved += p.approved;
    total += p.total;
  }
  return { approved, total };
}

function roleBadgeCls(badge: string): string {
  if (badge === 'Koordinator KTI') return 'bg-coffee text-paper border-coffee';
  if (badge === 'Pembimbing 1') return 'bg-yellow-300 text-yellow-950 border-yellow-400';
  if (badge === 'Pembimbing 2') return 'bg-indigo-100 text-indigo-900 border-indigo-300';
  if (badge === 'Siswa') return 'bg-emerald-100 text-emerald-900 border-emerald-300';
  return 'bg-stone-200 text-stone-700 border-stone-300';
}

export default function GroupSwitcherDrawer({
  open,
  onClose,
  onOpenJoin,
  onOpenNew,
}: {
  open: boolean;
  onClose: () => void;
  onOpenJoin: () => void;
  onOpenNew: () => void;
}) {
  const {
    project: activeProject,
    projects,
    selectProject,
    refreshProjects,
    activeEmail,
    coordinatorEmails,
    isCoordinator,
    isCloudMode,
  } = useProject();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const q = query.trim().toLowerCase();
  const filtered = projects.filter((p) => {
    if (!q) return true;
    const title = (p.metadata.title || '').toLowerCase();
    const authors = p.metadata.authors.map((a) => a.name.toLowerCase()).join(' ');
    const code = `${p.metadata.groupCode} ${p.metadata.advisorCode}`.toLowerCase();
    return title.includes(q) || authors.includes(q) || code.includes(q);
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshProjects();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Daftar Kelompok KTI"
      subtitle={
        isCoordinator
          ? `Tampilan Koordinator KTI · ${projects.length} kelompok terdaftar`
          : `${projects.length} kelompok KTI yang Anda ikuti / bimbing`
      }
      width="sm:w-[480px]"
    >
      <div className="p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari judul, nama siswa, atau kode…"
            className="flex-1 min-w-[180px] rounded-lg border border-warm bg-paper px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-coffee/30"
          />
          {isCloudMode && (
            <Button size="sm" variant="ghost" onClick={handleRefresh} disabled={refreshing} title="Muat ulang dari cloud">
              {refreshing ? '…' : '↻'}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onClose();
              onOpenJoin();
            }}
          >
            + Gabung Kode
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onClose();
              onOpenNew();
            }}
          >
            + Baru
          </Button>
        </div>

        <div className="space-y-2.5">
          {filtered.map((p) => {
            const isActive = p.id === activeProject.id;
            const prog = projectApprovalProgress(p);
            const pct = prog.total > 0 ? Math.round((prog.approved / prog.total) * 100) : 0;
            const authorNames = p.metadata.authors
              .map((a) => a.name.trim())
              .filter(Boolean)
              .join(', ');
            const roleForProject = resolveUserRole(activeEmail, p, coordinatorEmails);

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  selectProject(p.id);
                  onClose();
                }}
                className={`w-full text-left rounded-xl border p-3.5 transition space-y-2 ${
                  isActive
                    ? 'border-coffee bg-coffee-light/70 ring-2 ring-coffee/20'
                    : 'border-warm bg-paper hover:border-coffee/50 hover:bg-ivory/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-xs text-ink leading-snug line-clamp-2">
                    {p.metadata.title || 'Tanpa judul'}
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${roleBadgeCls(roleForProject.badge)}`}
                  >
                    {roleForProject.badge}
                  </span>
                </div>

                <div className="text-[11px] text-ink-muted truncate">
                  <strong>Penulis:</strong> {authorNames || 'Belum diisi'}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="px-1.5 py-0.5 rounded bg-ivory border border-warm text-[10px] font-semibold text-ink-muted">
                    {p.metadata.docKind === 'PROPOSAL' ? 'PROPOSAL' : 'LAPORAN HASIL'} · {p.metadata.groupCode}
                  </span>
                  <span className="font-semibold text-ink">
                    {prog.approved}/{prog.total} disetujui
                  </span>
                </div>

                <div className="h-1.5 rounded-full bg-warm/70 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </button>
            );
          })}

          {filtered.length === 0 && (
            <div className="text-center py-8 text-xs text-ink-muted">
              Tidak ada kelompok KTI yang cocok dengan pencarian “{query}”.
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
