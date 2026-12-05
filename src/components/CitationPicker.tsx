import { useEffect, useMemo, useRef, useState } from 'react';
import type { CslReference } from '../types/kti';
import { formatBibAuthors, formatInTextAuthor, formatInTextCitation, type CiteMode } from '../utils/citationEngine';
import { Button, Modal, inputCls } from './ui';

const TYPE_LABEL: Record<CslReference['type'], string> = {
  'article-journal': 'Jurnal',
  book: 'Buku',
  chapter: 'Bab Buku',
  'paper-conference': 'Prosiding',
  webpage: 'Web',
  thesis: 'Skripsi/Tesis',
};

export default function CitationPicker({
  open,
  references,
  onClose,
  onPick,
  onOpenLibrary,
}: {
  open: boolean;
  references: CslReference[];
  onClose: () => void;
  onPick: (refId: string, mode: CiteMode) => void;
  onOpenLibrary: () => void;
}) {
  const [q, setQ] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      const t = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return references;
    return references.filter((r) =>
      [formatInTextAuthor(r), formatBibAuthors(r), r.year, r.title, r.containerTitle || ''].join(' ').toLowerCase().includes(s),
    );
  }, [q, references]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pilih Sumber Pustaka"
      subtitle={
        <>
          Pilih <strong>Naratif</strong> (awal kalimat) atau <strong>Kurung</strong> (akhir kalimat)
        </>
      }
    >
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Cari penulis, tahun, atau judul…"
        className={`${inputCls} mb-3`}
      />
      {references.length === 0 ? (
        <div className="py-8 text-center text-xs text-ink-muted space-y-3">
          <p>Pustaka masih kosong. Tambahkan referensi dari Zotero, DOI, atau berkas .ris/.bib.</p>
          <Button variant="primary" onClick={onOpenLibrary}>
            Buka Pustaka
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-8 text-center text-xs text-ink-muted">
          Tidak ada referensi yang cocok dengan “<strong>{q}</strong>”.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((ref) => (
            <div key={ref.id} className="p-3 rounded-xl bg-ivory border border-warm space-y-2.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-coffee">
                    {formatInTextAuthor(ref)} ({ref.year})
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-paper border border-warm text-ink-muted">{TYPE_LABEL[ref.type]}</span>
                </div>
                <p className="text-xs text-ink font-medium line-clamp-2 mt-0.5">{ref.title}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['narrative', 'parenthetical'] as CiteMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onPick(ref.id, mode)}
                    className={`px-3 py-2.5 rounded-xl bg-paper border border-warm text-left transition active:bg-amber-100 ${
                      mode === 'narrative' ? 'hover:border-coffee' : 'hover:border-amber-700'
                    }`}
                  >
                    <div className={`text-[10px] uppercase tracking-wider font-bold ${mode === 'narrative' ? 'text-coffee' : 'text-amber-700'}`}>
                      {mode === 'narrative' ? 'Naratif' : 'Kurung'}
                    </div>
                    <div className="text-xs font-serif text-ink truncate mt-0.5">{formatInTextCitation(ref, mode)}</div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
