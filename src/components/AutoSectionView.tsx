/**
 * Read-only view for automatically generated sections (Sampul, Kata Pengantar,
 * Daftar Isi, Daftar Pustaka) shown in the editor column.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { SectionNode } from '../types/kti';
import { useProject } from '../state/ProjectContext';
import { autoSectionPreviewHtml, collectCitedIds, type PageMap } from '../compiler/compileDocument';
import { sectionKind } from '../utils/tree';
import { highlightMatchInElement, type FindHighlightTarget } from '../utils/findReplace';
import { Button } from './ui';

const INFO: Record<string, { zone: string; text: string }> = {
  cover: { zone: 'Sampul · tanpa nomor halaman', text: 'Dibuat otomatis dari Identitas Penelitian: jenis dokumen, judul (huruf kapital), penulis + NISN, madrasah, dan tahun.' },
  'kata-pengantar': {
    zone: 'Halaman Depan · Romawi (i)',
    text: 'Paragraf pembuka, daftar ucapan terima kasih bernomor (Kepala Madrasah, Pembimbing I & II, dan ucapan tambahan), serta blok tanda tangan disusun otomatis.',
  },
  'daftar-isi': {
    zone: 'Halaman Depan · Romawi (ii+)',
    text: 'Disusun dari semua judul yang masuk Daftar Isi (Level 1–3). Nomor halaman diukur pada Pass 1 dan disuntikkan pada Pass 2 penyusun A4.',
  },
  'daftar-pustaka': {
    zone: 'Halaman Akhir · Arab',
    text: 'Hanya sumber yang benar-benar dikutip (tag <cite data-ref-id>) yang dimasukkan, diurutkan abjad dengan format APA Indonesia dan indentasi gantung 1,27 cm.',
  },
};

export default function AutoSectionView({
  section,
  pageMap,
  findTarget,
  onEditMetadata,
  onOpenLibrary,
  onOpenPreview,
}: {
  section: SectionNode;
  pageMap: PageMap | null;
  findTarget?: FindHighlightTarget | null;
  onEditMetadata: () => void;
  onOpenLibrary: () => void;
  onOpenPreview: () => void;
}) {
  const { project } = useProject();
  const contentRef = useRef<HTMLDivElement>(null);
  const html = useMemo(() => autoSectionPreviewHtml(project, section, pageMap), [project, section, pageMap]);
  const kind = sectionKind(section);
  const info = INFO[section.id];
  const cited = kind === 'daftar-pustaka' ? collectCitedIds(project).size : 0;

  useEffect(() => {
    if (!findTarget || findTarget.sectionId !== section.id) return;
    const t = window.setTimeout(() => {
      if (!contentRef.current) return;
      highlightMatchInElement(contentRef.current, findTarget.query, findTarget.matchIndex, findTarget.options);
    }, 60);
    return () => window.clearTimeout(t);
  }, [findTarget, section.id]);

  return (
    <div className="bg-paper rounded-2xl border border-warm shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-warm bg-ivory space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-bold tracking-wider uppercase text-coffee">{info?.zone}</div>
            <h2 className="text-lg font-bold font-serif">{section.title}</h2>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-coffee-light text-coffee border border-warm">🔒 Otomatis</span>
        </div>
        <p className="text-xs text-ink-muted">{info?.text}</p>
        <div className="flex flex-wrap gap-2">
          {(kind === 'cover' || kind === 'kata-pengantar') && (
            <Button variant="primary" size="sm" onClick={onEditMetadata}>
              Edit Identitas Penelitian
            </Button>
          )}
          {kind === 'daftar-pustaka' && (
            <>
              <Button variant="primary" size="sm" onClick={onOpenLibrary}>
                Kelola Pustaka
              </Button>
              <span className="text-[11px] text-ink-muted self-center">
                {cited} sumber dikutip · {Math.max(0, project.references.length - cited)} belum dipakai
              </span>
            </>
          )}
          {kind === 'daftar-isi' && (
            <Button variant="primary" size="sm" onClick={onOpenPreview}>
              Susun Pratinjau A4 (2 pass)
            </Button>
          )}
          {kind === 'daftar-isi' && !pageMap && <span className="text-[11px] text-amber-700 self-center">Nomor halaman sementara — buka pratinjau untuk mengukur.</span>}
        </div>
      </div>
      <div className="p-4 sm:p-8 bg-white overflow-x-auto">
        <div ref={contentRef} className="kti-doc mx-auto" style={{ width: '140mm' }} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
}
