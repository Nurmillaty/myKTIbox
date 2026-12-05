# myKTIbox Studio

Aplikasi web untuk menulis, mengutip, dan menyusun PDF A4 **Karya Tulis Ilmiah (KTI)** siswa
**Madrasah Aliyah Alif Laam Miim Surabaya**.

React + TypeScript + Vite + Tailwind CSS + KaTeX. Semua data disimpan lewat `StorageAdapter`
(saat ini `localStorage`, siap diganti Firebase Firestore `asia-southeast2`, proyek `myktibox`).

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build ke dist/
```

## Fitur utama

| Area | Ringkasan |
| --- | --- |
| **Struktur terkunci** | Sampul → Kata Pengantar → Daftar Isi → Abstrak → BAB I–V (A./B. → 1./2.) → Daftar Pustaka → Lampiran I–V. Proposal = BAB I–III, Laporan Hasil = BAB I–V. Sub-judul Level 4 (hanya di BAB IV) tampil tebal tetapi tidak masuk Daftar Isi. |
| **Identitas Penelitian** | Laci `Identitas` mengisi `ProjectMetadata`; Sampul, Kata Pengantar (ucapan terima kasih bernomor 1–7, kota + tanggal, tanda tangan) dibuat otomatis. |
| **Penyusun A4 dua tahap** | `src/compiler/paginate.ts` – Pass 1 mengalirkan naskah ke kotak A4 nyata (140×227 mm) di luar layar, memecah paragraf per kata, tabel per baris, menjaga judul tetap bersama paragraf berikutnya, lalu mencatat halaman setiap judul/Tabel/Gambar. Pass 2 menyuntikkan nomor halaman ke Daftar Isi dan memverifikasi peta halaman stabil sebelum pratinjau atau `window.print()`. |
| **Tipografi** | Times New Roman 12 pt, spasi 1,5, rata kanan-kiri, inden 12,7 mm; margin 4-4-3-3 cm; nomor halaman 11 pt kanan bawah (i, ii… lalu 1, 2… mulai BAB I). |
| **Sitasi Indonesia** | `src/utils/citationEngine.ts`: parser .bib/.ris, deduplikasi DOI/judul+tahun, Crossref DOI, Zotero Web API v3, format `dan` / `dkk.` / `hlm.`, Daftar Pustaka APA Indonesia (hanya sumber yang dikutip). |
| **Bar sitasi** | Ketuk sitasi di editor → bar `Sitasi Aktif` (click/touchend/selectionchange): ubah Naratif ⇄ Kurung, `+ hlm.`, hapus, atau edit teks langsung. |
| **KaTeX** | Tombol `Σ` membuka keypad rumus; inline (`nowrap`) atau display bernomor otomatis per bab, mis. (3.1). |
| **Blok khusus** | Teks Arab RTL, transkrip wawancara `P:`/`N:`, tabel (Tabel X.Y di atas, 10,5 pt), gambar (kompresi Canvas 800 px JPEG 0,75, Gambar N di bawah). |
| **Mode Pembimbing** | Status per sub-bab (Draf / Menunggu Review / Revisi / Disetujui) + hitungan `x/y disetujui` per bab; stabilo kuning `<mark data-rev-id>` dengan kartu di laci Komentar Revisi. |

## Struktur kode

```
src/
  types/kti.ts                 skema data (sumber kebenaran)
  services/storage.ts          StorageAdapter + LocalStorageAdapter (+ sketsa FirestoreAdapter)
  utils/citationEngine.ts      mesin sitasi (port dari prototipe)
  utils/html.ts                sanitasi, hydrate/dehydrate KaTeX & gambar, angka Romawi, Title Case
  utils/numbering.ts           penomoran persamaan / tabel / gambar
  utils/tree.ts                pohon dokumen terkunci
  compiler/compileDocument.ts  merakit HTML per unit halaman
  compiler/paginate.ts         mesin paginasi dua tahap
  styles/paper.css             CSS A4 untuk pratinjau, cetak, dan pengukuran
  components/                  UI (editor, drawer, pratinjau)
```

## Mengganti ke Firestore

Implementasikan `StorageAdapter` (lihat komentar di akhir `src/services/storage.ts`) dan kembalikan
instansinya dari `getStorageAdapter()`. Komponen UI tidak perlu diubah.

## Cetak / PDF

Tombol **🖨 PDF** menjalankan penyusun dua tahap lalu membuka dialog cetak browser. Pilih
*Save as PDF*, ukuran **A4**, margin **None/Tidak ada**, dan aktifkan *Background graphics*.
