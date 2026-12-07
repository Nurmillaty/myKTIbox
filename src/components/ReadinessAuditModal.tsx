/**
 * Pre-submission readiness audit ("Cek Kelengkapan") modal and pure audit helper.
 * Scans the active KtiProject into "Perlu Diperbaiki" and "Saran Pemeriksaan"
 * with clickable jump links, without hard-blocking .docx or PDF exports.
 */
import type { KtiProject } from '../types/kti';
import { collectCitedIds, formatFormalName } from '../compiler/compileDocument';
import { citedRefIdsFromHtml, parseInert } from '../utils/html';
import { ID, babNumber, rootOf, sectionKind, sectionLabel, visibleSections } from '../utils/tree';
import { Button, Modal } from './ui';

export type AuditAction =
  | { kind: 'section'; sectionId: string }
  | { kind: 'revision'; sectionId: string; revId: string }
  | { kind: 'library' }
  | { kind: 'metadata' };

export interface AuditItem {
  id: string;
  title: string;
  detail: string;
  actionLabel: string;
  action: AuditAction;
}

export interface ReadinessAuditReport {
  mustFix: AuditItem[];
  suggestions: AuditItem[];
  totalIssues: number;
}

function isHtmlEmpty(html: string): boolean {
  if (!html || !html.trim()) return true;
  const body = parseInert(html);
  if ((body.textContent || '').trim()) return false;
  return !body.querySelector('img, table, figure, .katex-inline, .katex-block, blockquote, .transcript-line');
}

export function auditProjectReadiness(project: KtiProject): ReadinessAuditReport {
  const mustFix: AuditItem[] = [];
  const suggestions: AuditItem[] = [];
  const visible = visibleSections(project);
  const parentIds = new Set(visible.map((s) => s.parentId));

  // 1. Empty leaf sub-chapters in BAB I–V (excluding optional Lampiran)
  for (const s of visible) {
    const kind = sectionKind(s);
    const root = rootOf(visible, s);
    if (babNumber(root.id) === null) continue;
    const isLeaf = !parentIds.has(s.id);
    if (!isLeaf) continue;
    if (kind !== 'sub' && kind !== 'chapter') continue;
    if (isHtmlEmpty(s.contentHtml)) {
      const parentLabel = root.id === s.id ? '' : `${sectionLabel(root)} › `;
      mustFix.push({
        id: `empty-${s.id}`,
        title: `${parentLabel}${sectionLabel(s)} masih kosong`,
        detail: 'Sub-bab ini belum memiliki isi teks, tabel, rumus, atau gambar.',
        actionLabel: 'Buka Bagian',
        action: { kind: 'section', sectionId: s.id },
      });
    }
  }

  // 2. Unresolved yellow stabilo revision comments (!r.resolved), grouped by section
  const openBySection = new Map<string, typeof project.revisions>();
  for (const r of project.revisions) {
    if (r.resolved) continue;
    const list = openBySection.get(r.sectionId) ?? [];
    list.push(r);
    openBySection.set(r.sectionId, list);
  }
  for (const s of project.sections) {
    const revs = openBySection.get(s.id);
    if (!revs || revs.length === 0) continue;
    const first = revs[0];
    const root = rootOf(project.sections, s);
    const locLabel = root.id === s.id ? sectionLabel(s) : `${sectionLabel(root)} › ${sectionLabel(s)}`;
    mustFix.push({
      id: `rev-${s.id}`,
      title: `${revs.length} komentar revisi belum selesai di ${locLabel}`,
      detail: first.comment ? `“${first.comment}”` : 'Periksa sorotan stabilo kuning dari pembimbing.',
      actionLabel: 'Lihat Revisi',
      action: { kind: 'revision', sectionId: s.id, revId: first.id },
    });
  }

  // 3. Abstrak checks: missing content, missing Kata Kunci, or > 500 words
  const abstrak = visible.find((s) => s.id === ID.abstrak);
  if (abstrak) {
    const body = parseInert(abstrak.contentHtml || '');
    const pEl = body.querySelector('.abstrak-text');
    const kwEl = body.querySelector('.kata-kunci');
    const absText = (pEl ? pEl.textContent : body.textContent)?.trim() || '';
    const kwText = (kwEl?.textContent || '').replace(/^\s*Kata Kunci\s*:\s*/i, '').trim();
    const absWords = absText ? absText.split(/\s+/).length : 0;

    if (absWords === 0) {
      mustFix.push({
        id: 'abstrak-empty',
        title: 'Abstrak belum diisi',
        detail: 'Tuliskan ringkasan tujuan, metode, hasil, dan kesimpulan penelitian.',
        actionLabel: 'Isi Abstrak',
        action: { kind: 'section', sectionId: ID.abstrak },
      });
    } else if (absWords > 500) {
      suggestions.push({
        id: 'abstrak-long',
        title: `Abstrak berjumlah ${absWords.toLocaleString('id-ID')} kata (melebihi 500 kata)`,
        detail: 'Pertimbangkan untuk meringkas abstrak agar tetap ringkas dalam 1 halaman.',
        actionLabel: 'Buka Abstrak',
        action: { kind: 'section', sectionId: ID.abstrak },
      });
    }

    if (!kwText) {
      mustFix.push({
        id: 'abstrak-keywords',
        title: 'Kata Kunci pada Abstrak belum diisi',
        detail: 'Tambahkan 3–5 kata kunci yang dipisahkan koma.',
        actionLabel: 'Isi Kata Kunci',
        action: { kind: 'section', sectionId: ID.abstrak },
      });
    }
  }

  // 4. Broken citation chips & unused sources in Pustaka
  const refIds = new Set(project.references.map((r) => r.id));
  for (const s of visible) {
    const citedInSec = citedRefIdsFromHtml(s.contentHtml || '');
    const broken = citedInSec.filter((id) => !refIds.has(id));
    if (broken.length > 0) {
      const root = rootOf(visible, s);
      const locLabel = root.id === s.id ? sectionLabel(s) : `${sectionLabel(root)} › ${sectionLabel(s)}`;
      mustFix.push({
        id: `broken-cite-${s.id}`,
        title: `${broken.length} sitasi terputus di ${locLabel}`,
        detail: 'Sumber referensi untuk sitasi ini sudah dihapus atau tidak ada di Pustaka.',
        actionLabel: 'Periksa Sitasi',
        action: { kind: 'section', sectionId: s.id },
      });
    }
  }

  const citedIds = collectCitedIds(project);
  const unusedRefs = project.references.filter((r) => !citedIds.has(r.id));
  if (unusedRefs.length > 0) {
    const sampleTitles = unusedRefs
      .slice(0, 3)
      .map((r) => r.title || 'Tanpa Judul')
      .join('; ');
    suggestions.push({
      id: 'unused-refs',
      title: `${unusedRefs.length} referensi di Pustaka belum dikutip di naskah`,
      detail: `Referensi yang belum dikutip tidak otomatis masuk Daftar Pustaka (mis. ${sampleTitles}${
        unusedRefs.length > 3 ? '; …' : ''
      }).`,
      actionLabel: 'Buka Pustaka',
      action: { kind: 'library' },
    });
  }

  // 5. Missing student NISN or Pembimbing I name when Lembar Pengesahan is enabled
  if (project.metadata.includeApprovalPage) {
    const authors = project.metadata.authors || [];
    const missingNisnAuthors = authors.filter((a) => !a.nisn.trim());
    if (authors.length === 0 || missingNisnAuthors.length > 0) {
      const names = missingNisnAuthors.map((a) => a.name.trim() || 'Siswa').join(', ');
      mustFix.push({
        id: 'meta-nisn',
        title: 'NISN siswa belum dilengkapi untuk Lembar Pengesahan',
        detail:
          authors.length === 0
            ? 'Tambahkan minimal satu penulis siswa beserta NISN-nya di Identitas Penelitian.'
            : `NISN masih kosong untuk: ${names}.`,
        actionLabel: 'Buka Identitas',
        action: { kind: 'metadata' },
      });
    }

    if (!formatFormalName(project.metadata.advisor1Name)) {
      mustFix.push({
        id: 'meta-advisor1',
        title: 'Nama Pembimbing I belum diisi untuk Lembar Pengesahan',
        detail: 'Lengkapi nama lengkap dan gelar Pembimbing I di Identitas Penelitian.',
        actionLabel: 'Buka Identitas',
        action: { kind: 'metadata' },
      });
    }
  }

  return {
    mustFix,
    suggestions,
    totalIssues: mustFix.length + suggestions.length,
  };
}

export default function ReadinessAuditModal({
  open,
  report,
  compiling,
  exportingDocx,
  onClose,
  onJumpSection,
  onJumpRevision,
  onOpenLibrary,
  onOpenMetadata,
  onExportDocx,
  onPrint,
}: {
  open: boolean;
  report: ReadinessAuditReport;
  compiling: boolean;
  exportingDocx: boolean;
  onClose: () => void;
  onJumpSection: (sectionId: string) => void;
  onJumpRevision: (sectionId: string, revId: string) => void;
  onOpenLibrary: () => void;
  onOpenMetadata: () => void;
  onExportDocx: () => void;
  onPrint: () => void;
}) {
  const handleAction = (action: AuditAction) => {
    onClose();
    if (action.kind === 'section') onJumpSection(action.sectionId);
    else if (action.kind === 'revision') onJumpRevision(action.sectionId, action.revId);
    else if (action.kind === 'library') onOpenLibrary();
    else onOpenMetadata();
  };

  const renderGroup = (heading: string, items: AuditItem[], tone: 'red' | 'amber') => {
    if (!items.length) return null;
    const isRed = tone === 'red';
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
              isRed ? 'bg-red-100 text-red-900 border-red-300' : 'bg-amber-100 text-amber-900 border-amber-300'
            }`}
          >
            {heading} ({items.length})
          </span>
        </div>
        <div className="space-y-1.5">
          {items.map((item) => (
            <div
              key={item.id}
              className={`rounded-xl border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5 ${
                isRed ? 'bg-red-50/70 border-red-200' : 'bg-amber-50/70 border-amber-200'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-ink">{item.title}</div>
                <div className="text-[11px] text-ink-muted mt-0.5">{item.detail}</div>
              </div>
              <button
                type="button"
                onClick={() => handleAction(item.action)}
                className="shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-paper border border-warm text-coffee hover:bg-coffee-light transition whitespace-nowrap"
              >
                {item.actionLabel} →
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title="Cek Kelengkapan Pra-Pengumpulan"
      subtitle="Pemeriksaan otomatis sebelum ekspor .docx atau cetak PDF — Anda tetap dapat mengekspor kapan saja."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} className="mr-auto">
            Tutup
          </Button>
          <Button
            variant="dark"
            disabled={compiling}
            onClick={() => {
              onClose();
              onPrint();
            }}
          >
            🖨 Cetak PDF
          </Button>
          <Button
            variant="primary"
            disabled={compiling || exportingDocx}
            onClick={() => {
              onClose();
              onExportDocx();
            }}
          >
            {exportingDocx ? '⏳ Menyusun .docx…' : '📄 Tetap Ekspor .docx'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {report.totalIssues === 0 ? (
          <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-center space-y-1">
            <div className="text-sm font-bold text-emerald-900">Naskah Lengkap &amp; Siap Dikumpulkan</div>
            <p className="text-xs text-emerald-800">
              Seluruh sub-bab BAB I–V terisi, tidak ada komentar revisi terbuka, abstrak &amp; sitasi valid, serta identitas Lembar Pengesahan lengkap.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-warm bg-ivory px-3.5 py-2.5 text-xs text-ink-muted flex flex-wrap items-center gap-2">
            <span>
              Ditemukan <strong className="text-ink">{report.mustFix.length}</strong> hal perlu diperbaiki dan{' '}
              <strong className="text-ink">{report.suggestions.length}</strong> saran pemeriksaan.
            </span>
          </div>
        )}

        {renderGroup('Perlu Diperbaiki', report.mustFix, 'red')}
        {renderGroup('Saran Pemeriksaan', report.suggestions, 'amber')}
      </div>
    </Modal>
  );
}
