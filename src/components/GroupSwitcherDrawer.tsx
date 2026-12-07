/**
 * "Daftar Kelompok KTI" switcher drawer for Coordinators, Advisors, and multi-group Students.
 * Displays each group's title, authors, resolved role badge, and chapter approval progress (X/Y disetujui).
 */
import { useState } from 'react';
import type { KtiProject } from '../types/kti';
import { resolveUserRole } from '../services/storage';
import { useProject } from '../state/ProjectContext';
import { copyText, parseInert, toRomanUpper } from '../utils/html';
import { ID, chapterProgress, descendantsOf, sectionKind, visibleSections } from '../utils/tree';
import { Button, Drawer, Modal, useToast } from './ui';

function hasSectionContent(html: string): boolean {
  if (!html || !html.trim()) return false;
  const body = parseInert(html);
  if ((body.textContent || '').trim()) return true;
  return Boolean(body.querySelector('img, table, figure, .katex-inline, .katex-block, blockquote, .transcript-line'));
}

type ChapterDotState = 'approved' | 'in_progress' | 'empty';

function chapterBadgeState(
  project: KtiProject,
  babNum: number,
): { state: ChapterDotState; approved: number; total: number } {
  const babId = ID.bab(babNum);
  const chapterNode = project.sections.find((s) => s.id === babId);
  const desc = descendantsOf(project.sections, babId);
  const parentIds = new Set(desc.map((s) => s.parentId));
  const leaves = desc.filter((s) => !parentIds.has(s.id));
  const targets = leaves.length > 0 ? leaves : chapterNode ? [chapterNode] : [];

  const approved = targets.filter((s) => s.status === 'DISETUJUI').length;
  const total = targets.length;

  if (total > 0 && approved === total) {
    return { state: 'approved', approved, total };
  }

  const allNodes = chapterNode ? [chapterNode, ...desc] : desc;
  const hasProgress = allNodes.some(
    (s) =>
      hasSectionContent(s.contentHtml) ||
      s.status === 'MENUNGGU_REVIEW' ||
      s.status === 'REVISI' ||
      s.status === 'DISETUJUI',
  );

  return { state: hasProgress ? 'in_progress' : 'empty', approved, total };
}

function getProjectLastActiveIso(project: KtiProject): string | null {
  const candidates = [
    project.updatedAt || '',
    ...project.sections.map((s) => s.updatedAt || ''),
    ...project.revisions.map((r) => r.createdAt || ''),
  ].filter((t) => Boolean(t) && !Number.isNaN(Date.parse(t)));

  if (!candidates.length) return null;
  return candidates.reduce((latest, cur) => (Date.parse(cur) > Date.parse(latest) ? cur : latest));
}

function formatRelativeActivity(iso: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Aktif baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Aktif ${diffMin} menit lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `Aktif ${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  return `Aktif ${diffDay} hari lalu`;
}

const CHAPTER_DOT_STYLE: Record<ChapterDotState, { badge: string; dot: string; label: string }> = {
  approved: {
    badge: 'bg-emerald-50 text-emerald-900 border-emerald-300',
    dot: 'bg-emerald-500',
    label: 'Semua sub-bab Disetujui',
  },
  in_progress: {
    badge: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-500',
    label: 'Sedang dikerjakan / review / revisi',
  },
  empty: {
    badge: 'bg-stone-100 text-stone-500 border-stone-200',
    dot: 'bg-stone-400',
    label: 'Belum diisi',
  },
};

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
    deleteProject,
    activeEmail,
    coordinatorEmails,
    isCoordinator,
    isCloudMode,
  } = useProject();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KtiProject | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleCopyCode = async (e: React.MouseEvent, label: string, code: string) => {
    e.stopPropagation();
    const ok = await copyText(code);
    toast(ok ? `${label} (${code}) disalin` : `Gagal menyalin ${label}`);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const title = deleteTarget.metadata.title || 'Tanpa judul';
      await deleteProject(deleteTarget.id);
      setDeleteTarget(null);
      toast(`Proyek “${title}” dihapus`);
    } catch (err) {
      toast(`Gagal menghapus proyek: ${(err as Error)?.message || String(err)}`);
    } finally {
      setDeleting(false);
    }
  };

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
    } catch (err) {
      toast(`Gagal memuat ulang daftar kelompok: ${(err as Error)?.message || String(err)}`);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <Drawer
        open={open}
        onClose={() => {
          if (!deleteTarget) onClose();
        }}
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
            const lastActiveIso = getProjectLastActiveIso(p);
            const lastActiveLabel = formatRelativeActivity(lastActiveIso);
            const isProposal = p.metadata.docKind === 'PROPOSAL';

            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  selectProject(p.id);
                  onClose();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    selectProject(p.id);
                    onClose();
                  }
                }}
                className={`w-full text-left rounded-xl border p-3.5 transition space-y-2 cursor-pointer ${
                  isActive
                    ? 'border-coffee bg-coffee-light/70 ring-2 ring-coffee/20'
                    : 'border-warm bg-paper hover:border-coffee/50 hover:bg-ivory/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-xs text-ink leading-snug line-clamp-2 flex-1 min-w-0">
                    {p.metadata.title || 'Tanpa judul'}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${roleBadgeCls(roleForProject.badge)}`}
                    >
                      {roleForProject.badge}
                    </span>
                    {isCoordinator && (
                      <button
                        type="button"
                        title="Hapus proyek ini"
                        aria-label={`Hapus proyek ${p.metadata.title || 'Tanpa judul'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(p);
                        }}
                        className="inline-flex items-center justify-center w-6 h-6 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 transition shrink-0"
                      >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                          <path d="M10 11v6" />
                          <path d="M14 11v6" />
                          <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                <div className="text-[11px] text-ink-muted truncate">
                  <strong>Penulis:</strong> {authorNames || 'Belum diisi'}
                </div>

                {/* Copyable Siswa & Pembimbing codes */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-ivory border border-warm text-ink">
                    <span className="text-ink-muted">Siswa:</span>
                    <strong className="font-mono">{p.metadata.groupCode || '—'}</strong>
                    {p.metadata.groupCode && (
                      <button
                        type="button"
                        onClick={(e) => handleCopyCode(e, 'Kode Kelompok', p.metadata.groupCode)}
                        title="Salin Kode Kelompok (Siswa)"
                        className="ml-0.5 px-1.5 py-0.5 rounded bg-paper border border-warm/80 hover:border-coffee text-[10px] font-semibold text-coffee transition"
                      >
                        Salin
                      </button>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-ivory border border-warm text-ink">
                    <span className="text-ink-muted">Pembimbing:</span>
                    <strong className="font-mono">{p.metadata.advisorCode || '—'}</strong>
                    {p.metadata.advisorCode && (
                      <button
                        type="button"
                        onClick={(e) => handleCopyCode(e, 'Kode Pembimbing', p.metadata.advisorCode)}
                        title="Salin Kode Pembimbing"
                        className="ml-0.5 px-1.5 py-0.5 rounded bg-paper border border-warm/80 hover:border-coffee text-[10px] font-semibold text-coffee transition"
                      >
                        Salin
                      </button>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {[1, 2, 3, 4, 5].map((n) => {
                    const info = chapterBadgeState(p, n);
                    const style = CHAPTER_DOT_STYLE[info.state];
                    const hiddenInProposal = isProposal && n > 3;
                    const roman = toRomanUpper(n);
                    const title = hiddenInProposal
                      ? `BAB ${roman} (${style.label} · disembunyikan di mode Proposal)`
                      : `BAB ${roman}: ${info.approved}/${info.total} disetujui · ${style.label}`;
                    return (
                      <span
                        key={n}
                        title={title}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${style.badge} ${
                          hiddenInProposal ? 'opacity-45' : ''
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
                        BAB {roman}
                      </span>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-ivory border border-warm text-[10px] font-semibold text-ink-muted shrink-0">
                      {isProposal ? 'PROPOSAL' : 'LAPORAN HASIL'}
                    </span>
                    {lastActiveLabel && (
                      <span
                        className="text-[10.5px] text-ink-muted truncate"
                        title={
                          lastActiveIso
                            ? `Terakhir diubah: ${new Date(lastActiveIso).toLocaleString('id-ID', {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              })}`
                            : undefined
                        }
                      >
                        {lastActiveLabel}
                      </span>
                    )}
                  </div>
                  <span className="font-semibold text-ink shrink-0">
                    {prog.approved}/{prog.total} disetujui
                  </span>
                </div>

                <div className="h-1.5 rounded-full bg-warm/70 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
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

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Hapus Proyek KTI?"
        subtitle="Tindakan ini menghapus dokumen proyek secara permanen dari Firestore dan tidak dapat dibatalkan."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Batal
            </Button>
            <Button variant="danger" onClick={confirmDelete} disabled={deleting}>
              {deleting ? 'Menghapus…' : 'Hapus Permanen'}
            </Button>
          </>
        }
      >
        {deleteTarget && (
          <div className="space-y-2 text-xs">
            <div className="rounded-xl bg-ivory border border-warm p-3 space-y-1">
              <div className="font-bold text-ink">{deleteTarget.metadata.title || 'Tanpa judul'}</div>
              <div className="text-ink-muted">
                Siswa: <strong className="font-mono text-ink">{deleteTarget.metadata.groupCode || '—'}</strong> · Pembimbing:{' '}
                <strong className="font-mono text-ink">{deleteTarget.metadata.advisorCode || '—'}</strong>
              </div>
            </div>
            <p className="text-ink-muted">Pastikan proyek ini memang proyek uji coba/duplikat atau sudah diekspor cadangan JSON-nya.</p>
          </div>
        )}
      </Modal>
    </>
  );
}
