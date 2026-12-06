/**
 * ABSTRAK editor — enforces "one single-spaced paragraph + bold Kata Kunci line".
 * Stored as: <p class="abstrak-text">…</p><p class="kata-kunci"><strong>Kata Kunci:</strong> …</p>
 */
import { useEffect, useMemo, useState } from 'react';
import type { SectionNode } from '../types/kti';
import { editorLabel, useProject } from '../state/ProjectContext';
import { setSectionStatus, updateSectionContent } from '../state/projectOps';
import { cleanPastedPlainText, escapeHtml, parseInert, sanitizePastedParagraphs, stripTags } from '../utils/html';
import { Field, STATUS_META, StatusPill, inputCls } from './ui';

function parse(html: string): { text: string; keywords: string } {
  const body = parseInert(html || '');
  const p = body.querySelector('.abstrak-text');
  const kw = body.querySelector('.kata-kunci');
  return {
    text: (p ? p.textContent : body.textContent)?.trim() || '',
    keywords: (kw?.textContent || '').replace(/^\s*Kata Kunci\s*:\s*/i, '').trim(),
  };
}

export default function AbstractEditor({ section }: { section: SectionNode }) {
  const { project, update, resolvedRole } = useProject();
  const initial = useMemo(() => parse(section.contentHtml), [section.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState(initial.text);
  const [keywords, setKeywords] = useState(initial.keywords);
  const canEdit = resolvedRole.canEditContent;
  const canReview = resolvedRole.canReview;
  const readOnly = !canEdit;

  useEffect(() => {
    if (readOnly) return;
    const t = window.setTimeout(() => {
      const oneParagraph = text.replace(/\s*\n+\s*/g, ' ').trim();
      const html = `<p class="abstrak-text">${escapeHtml(oneParagraph)}</p><p class="kata-kunci"><strong>Kata Kunci:</strong> ${escapeHtml(keywords.trim())}</p>`;
      update((p) => updateSectionContent(p, section.id, html, editorLabel(resolvedRole)));
    }, 400);
    return () => window.clearTimeout(t);
  }, [text, keywords, section.id, update, resolvedRole, readOnly]);

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const overLimit = words > 500;
  const kwCount = keywords.split(/[,;]/).filter((k) => k.trim()).length;

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return;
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
    const next = `${text.slice(0, start)}${normalized}${text.slice(end)}`;
    setText(next);
    window.requestAnimationFrame(() => {
      const pos = start + normalized.length;
      ta.setSelectionRange(pos, pos);
    });
  };
  const statuses = canReview
    ? (['DRAF', 'MENUNGGU_REVIEW', 'REVISI', 'DISETUJUI'] as const)
    : canEdit
      ? (['DRAF', 'MENUNGGU_REVIEW'] as const)
      : ([] as const);

  return (
    <div className="bg-paper rounded-2xl border border-warm shadow-sm overflow-hidden">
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
      <div className="p-4 space-y-4">
        <Field label="Ringkasan (satu paragraf, spasi tunggal)" hint={`${words} kata · disarankan 150–250 kata. Baris baru otomatis digabung menjadi satu paragraf.`}>
          <textarea
            rows={10}
            readOnly={readOnly}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={handlePaste}
            className={`${inputCls} font-serif text-[15px] leading-snug text-justify`}
            placeholder="Tuliskan tujuan, metode, hasil, dan kesimpulan penelitian secara ringkas…"
          />
        </Field>
        <Field label="Kata Kunci" hint={`${kwCount} kata kunci · pisahkan dengan koma (3–5 kata kunci).`}>
          <input readOnly={readOnly} value={keywords} onChange={(e) => setKeywords(e.target.value)} className={inputCls} placeholder="tadarus, konsentrasi belajar, madrasah aliyah" />
        </Field>
        <div className="rounded-xl border border-warm bg-white p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-ink-muted mb-2">Pratinjau</div>
          <div className="kti-doc mx-auto" style={{ maxWidth: '140mm' }}>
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
