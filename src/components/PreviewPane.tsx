/**
 * Live A4 preview of the two-pass compiled document + page map (TOC / Tabel / Gambar).
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CompileResult, CompiledPage } from '../compiler/paginate';
import { buildTocEntries } from '../compiler/compileDocument';
import { useProject } from '../state/ProjectContext';
import { Button } from './ui';

const PAGE_W_PX = (210 / 25.4) * 96;
const PAGE_H_PX = (297 / 25.4) * 96;

export function A4Page({ page }: { page: CompiledPage }) {
  return (
    <div className="kti-page" data-zone={page.zone} data-unit={page.unitKey}>
      <div className="kti-page-content kti-doc" dangerouslySetInnerHTML={{ __html: page.html }} />
      {page.label && <div className="kti-page-number">{page.label}</div>}
    </div>
  );
}

export default function PreviewPane({
  result,
  compiling,
  exportingDocx,
  error,
  activeSectionId,
  splitMode = false,
  scrollContainerRef,
  onRecompile,
  onPrint,
  onExportDocx,
  onJump,
}: {
  result: CompileResult | null;
  compiling: boolean;
  exportingDocx: boolean;
  error: string | null;
  activeSectionId?: string;
  splitMode?: boolean;
  scrollContainerRef?: RefObject<HTMLDivElement>;
  onRecompile: () => void;
  onPrint: () => void;
  onExportDocx: () => void;
  onJump: (sectionId: string) => void;
}) {
  const { project } = useProject();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [showMap, setShowMap] = useState(false);
  const [activePageIdx, setActivePageIdx] = useState<number | null>(null);
  const lastScrolledKey = useRef<string>('');

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = zoom === 'fit' ? Math.min(1.25, Math.max(0.3, (width - 24) / PAGE_W_PX)) : zoom;
  const toc = result ? buildTocEntries(project) : [];

  const scrollToElement = (el: HTMLElement) => {
    const scroller = scrollContainerRef?.current;
    if (scroller) {
      const sRect = scroller.getBoundingClientRect();
      const pRect = el.getBoundingClientRect();
      const targetTop = pRect.top - sRect.top + scroller.scrollTop - 72;
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    } else {
      const top = el.getBoundingClientRect().top + window.scrollY - 140; // below sticky header + toolbar
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  };

  // Auto-scroll to & subtly highlight the page containing the active section.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !result || !activeSectionId) {
      setActivePageIdx(null);
      return;
    }

    wrap.querySelectorAll('.preview-active-sec').forEach((el) => el.classList.remove('preview-active-sec'));

    const escaped = CSS.escape(activeSectionId);
    const headingEl = wrap.querySelector<HTMLElement>(`[data-toc-id="${escaped}"], [data-sec-id="${escaped}"]`);
    let pageWrap: HTMLElement | null = headingEl ? headingEl.closest<HTMLElement>('[data-page-index]') : null;
    if (!pageWrap) {
      pageWrap = wrap.querySelector<HTMLElement>(`[data-unit-key="${escaped}"]`);
    }
    if (!pageWrap) {
      setActivePageIdx(null);
      return;
    }

    if (headingEl) {
      headingEl.classList.add('preview-active-sec');
    }

    const idx = Number(pageWrap.getAttribute('data-page-index'));
    setActivePageIdx(Number.isFinite(idx) ? idx : null);

    const scrollKey = `${activeSectionId}:${result.compiledAt}`;
    const sectionChanged = !lastScrolledKey.current.startsWith(`${activeSectionId}:`);
    lastScrolledKey.current = scrollKey;

    const scroller = scrollContainerRef?.current;
    if (scroller) {
      const sRect = scroller.getBoundingClientRect();
      const pRect = pageWrap.getBoundingClientRect();
      const alreadyVisible = pRect.top >= sRect.top + 36 && pRect.top <= sRect.bottom - 120;
      if (sectionChanged || !alreadyVisible) {
        scrollToElement(pageWrap);
      }
    } else if (sectionChanged && !splitMode) {
      scrollToElement(pageWrap);
    }
  }, [activeSectionId, result, scrollContainerRef, splitMode]);

  const jumpToPage = (label: string | undefined) => {
    if (!label) return;
    const el = wrapRef.current?.querySelector<HTMLElement>(`[data-page-label="${CSS.escape(label)}"]`);
    if (!el) return;
    scrollToElement(el);
  };

  return (
    <div className="space-y-3">
      <div
        className={`bg-paper rounded-2xl border border-warm px-3.5 py-2.5 flex flex-wrap items-center gap-2 sticky z-20 shadow-sm ${
          splitMode ? 'top-0' : 'top-[60px]'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold truncate">
            {splitMode ? 'Pratinjau A4 Langsung' : 'Pratinjau A4 · Penyusun Dua Tahap'}
          </div>
          <div className="text-[11px] text-ink-muted truncate">
            {compiling
              ? 'Menyusun ulang halaman A4…'
              : result
                ? splitMode
                  ? `${result.pages.length} halaman · ${result.passes} pass · ${result.durationMs} ms`
                  : `${result.pages.length} halaman · Pass 1 mengukur, Pass 2 menyuntik Daftar Isi · ${result.passes} pass${result.stable ? ' (stabil)' : ' (belum stabil)'} · ${result.durationMs} ms`
                : 'Belum disusun.'}
          </div>
        </div>
        <div className="flex items-center gap-1 flex-wrap shrink-0">
          <Button size="sm" className="shrink-0 whitespace-nowrap" variant={zoom === 'fit' ? 'primary' : 'secondary'} onClick={() => setZoom('fit')}>
            Pas
          </Button>
          <Button size="sm" className="shrink-0 whitespace-nowrap" variant={zoom === 1 ? 'primary' : 'secondary'} onClick={() => setZoom(1)}>
            100%
          </Button>
          <Button size="sm" className="shrink-0 whitespace-nowrap" variant={showMap ? 'primary' : 'secondary'} onClick={() => setShowMap((v) => !v)}>
            {splitMode ? 'Peta' : 'Peta Halaman'}
          </Button>
          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={onRecompile} disabled={compiling} title="Susun ulang pratinjau A4">
            {splitMode ? '↻' : '↻ Susun ulang'}
          </Button>
          {!splitMode && (
            <>
              <Button size="sm" className="shrink-0 whitespace-nowrap" variant="dark" onClick={onPrint} disabled={compiling}>
                🖨 Cetak / Simpan PDF
              </Button>
              <Button size="sm" className="shrink-0 whitespace-nowrap" variant="primary" onClick={onExportDocx} disabled={compiling || exportingDocx}>
                {exportingDocx ? '⏳ Menyusun .docx…' : '📄 Simpan .docx'}
              </Button>
            </>
          )}
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs px-3 py-2">{error}</div>}

      {showMap && result && (
        <div className="bg-paper rounded-2xl border border-warm p-3.5 grid md:grid-cols-3 gap-4 text-xs">
          <div className="md:col-span-2">
            <div className="font-bold mb-1.5">Judul (indexedInToc) → halaman terukur</div>
            <div className="max-h-64 overflow-y-auto">
              {toc.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="toc-preview-row w-full flex gap-2 py-0.5 text-left rounded px-1"
                  style={{ paddingLeft: (e.level - 1) * 14 + 4 }}
                  onClick={() => jumpToPage(result.toc[e.id])}
                  onDoubleClick={() => onJump(e.id)}
                >
                  <span className="flex-1 truncate">
                    {e.prefix} {e.title}
                  </span>
                  <span className="font-mono font-semibold">{result.toc[e.id] ?? '—'}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <div className="font-bold mb-1">Tabel</div>
              {result.tables.length ? (
                result.tables.map((t) => (
                  <button key={t.num} type="button" className="toc-preview-row w-full flex gap-2 text-left rounded px-1" onClick={() => jumpToPage(t.page)}>
                    <span className="flex-1 truncate">
                      Tabel {t.num} {t.caption}
                    </span>
                    <span className="font-mono font-semibold">{t.page}</span>
                  </button>
                ))
              ) : (
                <p className="text-ink-muted">—</p>
              )}
            </div>
            <div>
              <div className="font-bold mb-1">Gambar</div>
              {result.figures.length ? (
                result.figures.map((f) => (
                  <button key={f.num} type="button" className="toc-preview-row w-full flex gap-2 text-left rounded px-1" onClick={() => jumpToPage(f.page)}>
                    <span className="flex-1 truncate">
                      Gambar {f.num} {f.caption}
                    </span>
                    <span className="font-mono font-semibold">{f.page}</span>
                  </button>
                ))
              ) : (
                <p className="text-ink-muted">—</p>
              )}
            </div>
          </div>
        </div>
      )}

      <div ref={wrapRef} className={`flex flex-col items-center gap-5 pb-24 transition-opacity ${compiling ? 'opacity-70' : ''}`}>
        {result?.pages.map((p) => {
          const isCurrent = activePageIdx === p.index;
          return (
            <div
              key={p.index}
              data-page-index={p.index}
              data-unit-key={p.unitKey}
              data-page-label={p.label ?? 'cover'}
              className={`relative transition-shadow rounded-sm ${
                isCurrent ? 'ring-2 ring-coffee/60 ring-offset-2 ring-offset-ivory' : ''
              }`}
              style={{ width: PAGE_W_PX * scale, height: PAGE_H_PX * scale }}
            >
              <div className="page-scaler page-shadow absolute top-0 left-0" style={{ transform: `scale(${scale})` }}>
                <A4Page page={p} />
              </div>
              <div
                className={`absolute -left-1 top-1 -translate-x-full text-[10px] font-mono hidden xl:block ${
                  isCurrent ? 'text-coffee font-bold' : 'text-ink-muted'
                }`}
              >
                {p.label ?? 'sampul'}
              </div>
            </div>
          );
        })}
        {!result && !compiling && (
          <div className="py-20 text-sm text-ink-muted">
            <Button variant="primary" onClick={onRecompile}>
              Susun Pratinjau A4
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
