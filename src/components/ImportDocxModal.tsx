/**
 * Preview & confirmation modal for smart `.docx` manuscript import.
 */
import { useEffect, useMemo, useState } from 'react';
import type { CompressedAttachment } from '../types/kti';
import { useProject } from '../state/ProjectContext';
import type { DocxImportItem, DocxImportResult, ImportMode } from '../utils/importDocx';
import { stripTags } from '../utils/html';
import { isAutoSection, rootOf, sectionLabel, visibleSections } from '../utils/tree';
import { Button, Modal, inputCls } from './ui';

export interface DocxImportPlan {
  items: DocxImportItem[];
  unmatchedTargetId: string;
  unmatchedMode: ImportMode;
  attachments: Record<string, CompressedAttachment>;
}

export default function ImportDocxModal({
  open,
  result,
  onClose,
  onApply,
}: {
  open: boolean;
  result: DocxImportResult | null;
  onClose: () => void;
  onApply: (plan: DocxImportPlan) => void;
}) {
  const { project, resolvedRole } = useProject();
  const [items, setItems] = useState<DocxImportItem[]>([]);
  const [unmatchedTargetId, setUnmatchedTargetId] = useState('');
  const [unmatchedMode, setUnmatchedMode] = useState<ImportMode>('append');
  const [unmatchedOpen, setUnmatchedOpen] = useState(false);

  const lockedIds = useMemo(
    () =>
      new Set(
        resolvedRole.role === 'SISWA'
          ? project.sections.filter((s) => s.status === 'DISETUJUI').map((s) => s.id)
          : [],
      ),
    [project.sections, resolvedRole.role],
  );

  useEffect(() => {
    if (!result) return;
    setItems(
      result.items.map((it) => ({
        ...it,
        selected: lockedIds.has(it.sectionId) ? false : it.selected,
      })),
    );
    setUnmatchedTargetId('');
    setUnmatchedMode('append');
    setUnmatchedOpen(result.items.length === 0 && Boolean(result.unmatchedHtml));
  }, [result, lockedIds]);

  const editableSections = useMemo(() => {
    const visible = visibleSections(project);
    return visible
      .filter((s) => !isAutoSection(s))
      .map((s) => {
        const root = rootOf(visible, s);
        const label = root.id === s.id ? sectionLabel(s) : `${sectionLabel(root)} › ${sectionLabel(s)}`;
        return { id: s.id, label, locked: lockedIds.has(s.id) };
      });
  }, [project, lockedIds]);

  const selectedItems = items.filter((i) => i.selected && !lockedIds.has(i.sectionId));
  const selectedWords =
    selectedItems.reduce((sum, i) => sum + i.wordCount, 0) +
    (unmatchedTargetId && !lockedIds.has(unmatchedTargetId) && result?.unmatchedWordCount ? result.unmatchedWordCount : 0);
  const attachmentCount = result ? Object.keys(result.attachments).length : 0;
  const canApply = selectedItems.length > 0 || Boolean(unmatchedTargetId && !lockedIds.has(unmatchedTargetId) && result?.unmatchedHtml);

  const toggleItem = (sectionId: string) => {
    if (lockedIds.has(sectionId)) return;
    setItems((prev) => prev.map((it) => (it.sectionId === sectionId ? { ...it, selected: !it.selected } : it)));
  };

  const setItemMode = (sectionId: string, mode: ImportMode) => {
    if (lockedIds.has(sectionId)) return;
    setItems((prev) => prev.map((it) => (it.sectionId === sectionId ? { ...it, mode } : it)));
  };

  const toggleAll = (selected: boolean) => {
    setItems((prev) => prev.map((it) => ({ ...it, selected: lockedIds.has(it.sectionId) ? false : selected })));
  };

  const handleApply = () => {
    if (!result || !canApply) return;
    onApply({
      items: selectedItems,
      unmatchedTargetId,
      unmatchedMode,
      attachments: result.attachments,
    });
  };

  const unmatchedPreview = useMemo(() => {
    if (!result?.unmatchedHtml) return '';
    return stripTags(result.unmatchedHtml).replace(/\s+/g, ' ').trim();
  }, [result]);

  return (
    <Modal
      open={open && Boolean(result)}
      onClose={onClose}
      title="Impor Naskah dari .docx"
      subtitle={result ? `Berkas: ${result.fileName}` : undefined}
      wide
      footer={
        <>
          <span className="text-[11px] text-ink-muted mr-auto">
            {selectedItems.length} bagian dipilih · {selectedWords.toLocaleString('id-ID')} kata
            {attachmentCount > 0 ? ` · ${attachmentCount} gambar` : ''}
          </span>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" disabled={!canApply} onClick={handleApply}>
            Terapkan Impor
          </Button>
        </>
      }
    >
      {result && (
        <div className="space-y-4">
          {items.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold uppercase tracking-wider text-coffee">
                  Bagian Terdeteksi ({items.length})
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <button type="button" className="text-coffee font-semibold hover:underline" onClick={() => toggleAll(true)}>
                    Pilih semua
                  </button>
                  <span className="text-warm">·</span>
                  <button type="button" className="text-ink-muted hover:text-ink hover:underline" onClick={() => toggleAll(false)}>
                    Kosongkan
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 max-h-[42vh] overflow-y-auto pr-1">
                {items.map((item) => {
                  const isLocked = lockedIds.has(item.sectionId);
                  return (
                    <div
                      key={item.sectionId}
                      className={`rounded-xl border px-3 py-2.5 flex flex-wrap items-center gap-2.5 transition ${
                        isLocked
                          ? 'border-emerald-200 bg-emerald-50/60 opacity-75'
                          : item.selected
                            ? 'border-coffee/40 bg-paper'
                            : 'border-warm bg-ivory/60 opacity-65'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-warm accent-coffee cursor-pointer shrink-0 disabled:cursor-not-allowed"
                        checked={item.selected && !isLocked}
                        disabled={isLocked}
                        onChange={() => toggleItem(item.sectionId)}
                        aria-label={`Pilih ${item.sectionTitle}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[10.5px] font-bold uppercase tracking-wider text-coffee truncate">
                          {item.chapterLabel}
                        </div>
                        <div className="text-xs font-semibold text-ink truncate">{item.sectionTitle}</div>
                        <div className="text-[11px] text-ink-muted flex flex-wrap items-center gap-1.5">
                          <span>{item.wordCount.toLocaleString('id-ID')} kata</span>
                          {item.hasExistingContent && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
                              Sudah berisi
                            </span>
                          )}
                          {isLocked && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                              🔒 Disetujui (terkunci)
                            </span>
                          )}
                        </div>
                      </div>

                      <div
                        className="inline-flex shrink-0 p-0.5 rounded-lg bg-ivory border border-warm text-[11px] font-semibold"
                        role="group"
                        aria-label={`Mode impor untuk ${item.sectionTitle}`}
                      >
                        <button
                          type="button"
                          disabled={!item.selected || isLocked}
                          onClick={() => setItemMode(item.sectionId, 'replace')}
                          className={`px-2 py-1 rounded-md transition ${
                            item.mode === 'replace' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          Timpa
                        </button>
                        <button
                          type="button"
                          disabled={!item.selected || isLocked}
                          onClick={() => setItemMode(item.sectionId, 'append')}
                          className={`px-2 py-1 rounded-md transition ${
                            item.mode === 'append' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          Tambahkan
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              Tidak ada judul bab atau sub-bab yang cocok secara otomatis. Anda dapat memasukkan teks di bawah ini ke bagian yang diinginkan.
            </div>
          )}

          {result.unmatchedHtml && (
            <div className="rounded-xl border border-warm bg-ivory/70 p-3 space-y-2.5">
              <button
                type="button"
                onClick={() => setUnmatchedOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <div>
                  <div className="text-xs font-bold text-ink">
                    Teks Sebelum Judul / Belum Terpetakan ({result.unmatchedWordCount.toLocaleString('id-ID')} kata)
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    Paragraf yang muncul sebelum judul bab/sub-bab yang dikenali.
                  </div>
                </div>
                <span className="text-xs font-semibold text-coffee shrink-0">
                  {unmatchedOpen ? 'Sembunyikan ▴' : 'Lihat pratinjau ▾'}
                </span>
              </button>

              {unmatchedOpen && (
                <div className="rounded-lg border border-warm bg-white px-3 py-2 text-xs font-serif text-ink max-h-32 overflow-y-auto leading-relaxed">
                  {unmatchedPreview.slice(0, 800)}
                  {unmatchedPreview.length > 800 ? '…' : ''}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Masukkan ke bagian"
                  value={unmatchedTargetId}
                  onChange={(e) => setUnmatchedTargetId(e.target.value)}
                  className={`${inputCls} flex-1 min-w-[200px] text-xs`}
                >
                  <option value="">Masukkan ke bagian… (abaikan)</option>
                  {editableSections.map((s) => (
                    <option key={s.id} value={s.id} disabled={s.locked}>
                      {s.label}
                      {s.locked ? ' (Disetujui — terkunci)' : ''}
                    </option>
                  ))}
                </select>
                {unmatchedTargetId && (
                  <div className="inline-flex shrink-0 p-0.5 rounded-lg bg-paper border border-warm text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setUnmatchedMode('replace')}
                      className={`px-2 py-1 rounded-md transition ${
                        unmatchedMode === 'replace' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      Timpa
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnmatchedMode('append')}
                      className={`px-2 py-1 rounded-md transition ${
                        unmatchedMode === 'append' ? 'bg-coffee text-paper' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      Tambahkan
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {result.warnings.length > 0 && (
            <div className="text-[11px] text-ink-muted bg-ivory/60 border border-warm rounded-lg px-3 py-2">
              <span className="font-semibold text-ink">Catatan konversi:</span> {result.warnings[0]}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
