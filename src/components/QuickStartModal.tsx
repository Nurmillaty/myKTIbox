/**
 * Compact Student Quick-Start workflow & keyboard shortcuts modal ("?").
 */
import { Button, Modal } from './ui';

const WORKFLOW_STEPS = [
  {
    num: '1',
    title: 'Lengkapi Identitas Penelitian',
    desc: 'Isi judul KTI, nama & NISN siswa, serta nama Pembimbing I/II agar Sampul, Kata Pengantar, dan Lembar Pengesahan terisi otomatis.',
  },
  {
    num: '2',
    title: 'Tulis & Sisipkan Sitasi dengan @',
    desc: 'Ketik @ di dalam paragraf untuk memilih sumber dari Pustaka dalam format Naratif atau Kurung, lalu daftar pustaka tersusun otomatis.',
  },
  {
    num: '3',
    title: 'Pantau Tata Letak A4 di Mode Split',
    desc: 'Gunakan mode Split di layar lebar untuk melihat hasil halaman A4 (margin 4-4-3-3 cm) beserta nomor halaman Daftar Isi secara langsung.',
  },
  {
    num: '4',
    title: 'Jalankan Cek Kelengkapan',
    desc: 'Klik Cek Kelengkapan di bilah atas untuk memeriksa sub-bab kosong, komentar revisi, dan keutuhan sitasi sebelum mengunduh .docx / PDF.',
  },
];

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: '@', desc: 'Sisipkan sitasi cepat dari Pustaka (Naratif / Kurung)' },
  { keys: 'Ctrl+F / Ctrl+H', desc: 'Cari & Ganti teks pada bagian aktif atau seluruh naskah' },
  { keys: 'Ctrl+Z / Ctrl+Y', desc: 'Urungkan (Undo) atau Ulangi (Redo) penyuntingan' },
  { keys: 'Ctrl+V (Word / Excel)', desc: 'Tempel teks dan tabel dengan pembersihan format otomatis' },
  { keys: 'Seret & Lepas Gambar', desc: 'Tarik berkas gambar ke editor untuk kompresi otomatis' },
];

export default function QuickStartModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Panduan Cepat & Pintasan"
      subtitle="Alur penulisan KTI dan fitur cepat myKTIbox Studio"
      footer={
        <Button variant="primary" onClick={onClose}>
          Mengerti
        </Button>
      }
    >
      <div className="space-y-5">
        <section className="space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-coffee">Alur Kerja 4 Langkah</h4>
          <div className="grid sm:grid-cols-2 gap-2.5">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num} className="rounded-xl border border-warm bg-ivory/70 p-3 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-coffee text-paper text-[11px] font-bold flex items-center justify-center shrink-0">
                    {step.num}
                  </span>
                  <span className="text-xs font-bold text-ink">{step.title}</span>
                </div>
                <p className="text-[11px] text-ink-muted leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-coffee">Pintasan &amp; Fitur Cepat</h4>
          <div className="rounded-xl border border-warm bg-paper divide-y divide-warm/70">
            {SHORTCUTS.map((s) => (
              <div key={s.keys} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <kbd className="px-2 py-0.5 rounded-md bg-ivory border border-warm font-mono text-[11px] font-semibold text-ink">
                  {s.keys}
                </kbd>
                <span className="text-ink-muted text-[11.5px] flex-1 text-right min-w-[180px]">{s.desc}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  );
}
