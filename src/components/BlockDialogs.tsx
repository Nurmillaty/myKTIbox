/**
 * Insert dialogs for domain blocks: Tabel, Gambar, Teks Arab (RTL), Transkrip Wawancara.
 */
import { useEffect, useState } from 'react';
import { compressImage, JPEG_QUALITY, MAX_WIDTH, type CompressedImage } from '../utils/image';
import { escapeHtml } from '../utils/html';
import { Button, Field, Modal, inputCls } from './ui';

export function TableDialog({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (caption: string, rows: number, cols: number, header: boolean) => void;
}) {
  const [caption, setCaption] = useState('');
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [header, setHeader] = useState(true);
  useEffect(() => {
    if (open) setCaption('');
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Sisipkan Tabel"
      subtitle="Judul tabel berada di atas dan dinomori otomatis (Tabel X.Y). Isi tabel 10,5 pt spasi tunggal."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" onClick={() => onInsert(caption, rows, cols, header)}>
            Sisipkan Tabel
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Judul tabel">
          <input className={inputCls} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="mis. Distribusi Responden Berdasarkan Kelas" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Jumlah baris isi">
            <input type="number" min={1} max={40} className={inputCls} value={rows} onChange={(e) => setRows(Math.max(1, Math.min(40, Number(e.target.value) || 1)))} />
          </Field>
          <Field label="Jumlah kolom">
            <input type="number" min={1} max={8} className={inputCls} value={cols} onChange={(e) => setCols(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> Baris judul kolom (header)
        </label>
      </div>
    </Modal>
  );
}

export function FigureDialog({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (img: CompressedImage, caption: string) => void;
}) {
  const [img, setImg] = useState<CompressedImage | null>(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setImg(null);
      setCaption('');
      setErr(null);
    }
  }, [open]);

  const onFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      setImg(await compressImage(file));
      if (!caption) setCaption(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Sisipkan Gambar"
      subtitle={`Dikompres di perangkat: lebar maks. ${MAX_WIDTH}px, JPEG kualitas ${JPEG_QUALITY}. Keterangan “Gambar N” di bawah gambar.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" disabled={!img} onClick={() => img && onInsert(img, caption)}>
            Sisipkan Gambar
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-warm rounded-2xl p-5 bg-ivory cursor-pointer hover:border-coffee">
          <span className="text-sm font-semibold text-coffee">{busy ? 'Mengompres…' : 'Pilih / ambil foto'}</span>
          <span className="text-[11px] text-ink-muted">JPG, PNG, atau WebP</span>
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {err && <p className="text-xs text-red-700 font-semibold">{err}</p>}
        {img && (
          <div className="space-y-1.5">
            <img src={img.dataUrl} alt="Pratinjau" className="max-h-56 mx-auto rounded-lg border border-warm" />
            <p className={`text-[11px] text-center ${img.bytes > 100 * 1024 ? 'text-amber-700 font-semibold' : 'text-ink-muted'}`}>
              {img.width}×{img.height}px · {Math.max(1, Math.round(img.bytes / 1024))} KB
              {img.bytes > 100 * 1024 ? ' — melebihi 100 KB, pertimbangkan memotong gambar agar penyimpanan tidak penuh.' : ''}
            </p>
          </div>
        )}
        <Field label="Keterangan gambar">
          <input className={inputCls} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="mis. Kegiatan tadarus pagi di masjid madrasah" />
        </Field>
      </div>
    </Modal>
  );
}

export function ArabicDialog({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (html: string) => void }) {
  const [ar, setAr] = useState('');
  const [tr, setTr] = useState('');
  const [source, setSource] = useState('');
  useEffect(() => {
    if (open) {
      setAr('');
      setTr('');
      setSource('');
    }
  }, [open]);
  const build = () => {
    let html = `<blockquote dir="rtl" lang="ar">${escapeHtml(ar.trim()).replace(/\n+/g, '<br>')}</blockquote>`;
    if (tr.trim()) html += `<p>Artinya: “${escapeHtml(tr.trim())}”${source.trim() ? ` (${escapeHtml(source.trim())})` : ''}.</p>`;
    return html;
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Teks Arab (Ayat / Hadis)"
      subtitle='Blok kanan-ke-kiri (dir="rtl") dengan huruf Arab, opsional dengan terjemahan.'
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" disabled={!ar.trim()} onClick={() => onInsert(build())}>
            Sisipkan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Teks Arab">
          <textarea
            dir="rtl"
            lang="ar"
            rows={4}
            value={ar}
            onChange={(e) => setAr(e.target.value)}
            className={`${inputCls} text-2xl leading-loose`}
            style={{ fontFamily: "'Traditional Arabic', Amiri, serif" }}
            placeholder="اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ"
          />
        </Field>
        <Field label="Terjemahan (opsional)">
          <textarea rows={2} value={tr} onChange={(e) => setTr(e.target.value)} className={inputCls} placeholder="Bacalah dengan (menyebut) nama Tuhanmu yang menciptakan" />
        </Field>
        <Field label="Sumber (opsional)">
          <input value={source} onChange={(e) => setSource(e.target.value)} className={inputCls} placeholder="QS. Al-‘Alaq [96]: 1" />
        </Field>
      </div>
    </Modal>
  );
}

export function parseTranscript(text: string): { speaker: 'P' | 'N'; text: string }[] {
  const out: { speaker: 'P' | 'N'; text: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(P|N|Pewawancara|Narasumber|Peneliti|Informan)\s*[:：]\s*(.*)$/i);
    if (m) {
      const who = m[1].toLowerCase();
      const speaker: 'P' | 'N' = who === 'p' || who === 'pewawancara' || who === 'peneliti' ? 'P' : 'N';
      out.push({ speaker, text: m[2] });
    } else if (out.length) {
      out[out.length - 1].text += ` ${line}`;
    } else {
      out.push({ speaker: 'P', text: line });
    }
  }
  return out;
}

export function TranscriptDialog({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (html: string) => void }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (open) setText('P: \nN: ');
  }, [open]);
  const turns = parseTranscript(text).filter((t) => t.text.trim());
  const html = turns.map((t) => `<div class="transcript-line" data-speaker="${t.speaker}">${escapeHtml(t.text.trim())}</div>`).join('');
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Transkrip Wawancara"
      subtitle="Satu giliran per baris, diawali P: (Pewawancara) atau N: (Narasumber). Cocok untuk LAMPIRAN."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" disabled={!turns.length} onClick={() => onInsert(html)}>
            Sisipkan {turns.length} giliran
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} className={`${inputCls} font-mono text-xs`} />
        {turns.length > 0 && (
          <div className="rounded-xl border border-warm bg-white p-3 max-h-48 overflow-y-auto">
            <div className="kti-doc kti-editor !min-h-0 !pb-0 text-[11pt]" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        )}
      </div>
    </Modal>
  );
}
