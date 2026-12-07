/**
 * Pustaka drawer — Zotero Web API v3 sync, Crossref DOI, .ris/.bib import,
 * manual entry, searchable library list, and copyable Daftar Pustaka.
 */
import { useMemo, useRef, useState } from 'react';
import type { CslReference, ReferenceSourceType } from '../types/kti';
import { useProject } from '../state/ProjectContext';
import { addReferences, removeReference, setZoteroConfig, upsertReference } from '../state/projectOps';
import {
  SOURCE_TYPE_LABELS,
  authorsToLines,
  compileBibliography,
  fetchCrossrefByDoi,
  fetchZoteroLibrary,
  formatDaftarPustakaHTML,
  formatDaftarPustakaPlainText,
  formatInTextAuthor,
  inferSourceType,
  mergeReferences,
  parseAuthorLines,
  parseReferenceFile,
} from '../utils/citationEngine';
import { collectCitedIds } from '../compiler/compileDocument';
import { copyText, uid } from '../utils/html';
import { Button, Drawer, Field, inputCls, useToast } from './ui';

type Msg = { text: string; tone: 'info' | 'ok' | 'err' } | null;
const toneCls = { info: 'text-coffee', ok: 'text-emerald-700 font-semibold', err: 'text-red-700 font-semibold' };

const SOURCE_TYPES: { value: ReferenceSourceType; label: string; cslType: CslReference['type'] }[] = [
  { value: 'book', label: 'Buku', cslType: 'book' },
  { value: 'journal', label: 'Artikel Jurnal', cslType: 'article-journal' },
  { value: 'scripture', label: "Al-Qur'an / Hadis", cslType: 'book' },
  { value: 'regulation', label: 'Peraturan / Dokumen', cslType: 'book' },
  { value: 'web', label: 'Situs Web', cslType: 'webpage' },
];

const emptyRef = (): CslReference => ({
  id: uid('man'),
  type: 'article-journal',
  sourceType: 'journal',
  title: '',
  authors: [],
  year: '',
});

function parseRegulationAuthors(text: string): CslReference['authors'] {
  return text
    .split(/\n|;/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      if (l.includes(',') || /^\{.+\}$/.test(l) || l.startsWith('=')) {
        return parseAuthorLines(l)[0];
      }
      return { family: l, literal: l };
    });
}

export default function LibraryDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, update } = useProject();
  const toast = useToast();
  const cfg = project.zoteroConfig;
  const [zType, setZType] = useState<'group' | 'user'>(cfg?.libraryType || 'group');
  const [zId, setZId] = useState(cfg?.libraryId || '');
  const [zKey, setZKey] = useState(cfg?.apiKey || '');
  const [zMsg, setZMsg] = useState<Msg>(null);
  const [zBusy, setZBusy] = useState(false);
  const [doi, setDoi] = useState('');
  const [dMsg, setDMsg] = useState<Msg>(null);
  const [dBusy, setDBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [q, setQ] = useState('');
  const [form, setForm] = useState<CslReference | null>(null);
  const [authorText, setAuthorText] = useState('');
  const [formDoi, setFormDoi] = useState('');
  const [formDoiMsg, setFormDoiMsg] = useState<Msg>(null);
  const [formDoiBusy, setFormDoiBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const cited = useMemo(() => collectCitedIds(project), [project]);
  const citeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    project.sections.forEach((s) => {
      const re = /data-ref-id="([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s.contentHtml))) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    });
    return counts;
  }, [project.sections]);
  const bibliography = useMemo(() => compileBibliography(project.references, cited), [project.references, cited]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return project.references.filter((r) => !s || `${formatInTextAuthor(r)} ${r.year} ${r.title} ${r.containerTitle || ''}`.toLowerCase().includes(s));
  }, [q, project.references]);

  const syncZotero = async () => {
    if (!zId.trim()) {
      setZMsg({ text: 'Masukkan Zotero Group ID atau User ID terlebih dahulu.', tone: 'err' });
      return;
    }
    setZBusy(true);
    setZMsg({ text: 'Menghubungi Zotero Web API v3…', tone: 'info' });
    try {
      const items = await fetchZoteroLibrary({ libraryType: zType, libraryId: zId, apiKey: zKey });
      const { added, duplicates: dup } = mergeReferences(project.references, items);
      update((p) =>
        setZoteroConfig(addReferences(p, items).project, {
          libraryType: zType,
          libraryId: zId.trim(),
          apiKey: zKey.trim() || undefined,
          lastSyncedAt: new Date().toISOString(),
        }),
      );
      setZMsg(
        items.length === 0
          ? { text: 'Koleksi Zotero kosong.', tone: 'info' }
          : { text: `Berhasil: ${added} referensi baru dari Zotero${dup ? ` (${dup} duplikat dilewati)` : ''}.`, tone: 'ok' },
      );
      toast(`${added} pustaka Zotero ditambahkan`);
    } catch (e) {
      setZMsg({ text: `Gagal sinkronisasi: ${(e as Error).message}`, tone: 'err' });
    } finally {
      setZBusy(false);
    }
  };

  const addDoi = async () => {
    if (!doi.trim()) {
      setDMsg({ text: 'Tempel nomor DOI jurnal terlebih dahulu.', tone: 'err' });
      return;
    }
    setDBusy(true);
    setDMsg({ text: 'Mengambil metadata dari Crossref…', tone: 'info' });
    try {
      const ref = await fetchCrossrefByDoi(doi);
      const { added } = mergeReferences(project.references, [ref]);
      update((p) => addReferences(p, [ref]).project);
      setDMsg(added ? { text: `Ditambahkan: ${formatInTextAuthor(ref)} (${ref.year})`, tone: 'ok' } : { text: 'DOI ini sudah ada di pustaka.', tone: 'info' });
      setDoi('');
    } catch (e) {
      setDMsg({ text: `Gagal mengambil DOI: ${(e as Error).message}`, tone: 'err' });
    } finally {
      setDBusy(false);
    }
  };

  const importFiles = async (files: FileList | File[] | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    try {
      const all: CslReference[] = [];
      const formats = new Set<string>();
      for (const f of list) {
        const { refs, format } = parseReferenceFile(f.name, await f.text());
        if (refs.length) formats.add(format);
        all.push(...refs);
      }
      const { added, duplicates: dup } = mergeReferences(project.references, all);
      update((p) => addReferences(p, all).project);
      if (!all.length) setDMsg({ text: 'Tidak ditemukan entri valid di dalam file .ris / .bib.', tone: 'err' });
      else {
        setDMsg({ text: `Impor ${Array.from(formats).join(' / ')}: ${added} referensi ditambahkan${dup ? ` (${dup} duplikat dilewati)` : ''}.`, tone: 'ok' });
        toast(`${added} referensi ditambahkan`);
      }
    } catch (e) {
      setDMsg({ text: `Gagal membaca file: ${(e as Error).message}`, tone: 'err' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const del = (r: CslReference) => {
    const n = citeCounts.get(r.id) || 0;
    if (n > 0 && !window.confirm(`Sumber ini masih dikutip ${n}× di naskah. Tetap hapus dari pustaka?`)) return;
    update((p) => removeReference(p, r.id));
    toast('Referensi dihapus dari pustaka');
  };

  const openForm = (r?: CslReference) => {
    const ref = r ? { ...r, sourceType: inferSourceType(r) } : emptyRef();
    setForm(ref);
    setAuthorText(authorsToLines(ref.authors));
    setFormDoi(ref.doi || '');
    setFormDoiMsg(null);
  };

  const buildCleanRef = (draft: CslReference, rawAuthors: string): CslReference => {
    const st = inferSourceType(draft);
    const authors = st === 'regulation' ? parseRegulationAuthors(rawAuthors) : parseAuthorLines(rawAuthors);
    const fallbackAuthors = st === 'scripture' ? authors : authors.length ? authors : [{ family: 'Anonim', literal: 'Anonim' }];
    const rawYear = (draft.year || '').trim();
    const year = st === 'scripture' ? rawYear : rawYear || 't.t.';
    return Object.fromEntries(
      Object.entries({
        ...draft,
        sourceType: st,
        authors: fallbackAuthors,
        year,
      }).filter(([k, v]) => (k === 'authors' ? true : k === 'year' && st === 'scripture' ? true : v !== '' && v !== undefined)),
    ) as unknown as CslReference;
  };

  const lookupFormDoi = async () => {
    if (!form) return;
    if (!formDoi.trim()) {
      setFormDoiMsg({ text: 'Masukkan nomor DOI terlebih dahulu (mis. 10.1016/j.compedu.2024...).', tone: 'err' });
      return;
    }
    setFormDoiBusy(true);
    setFormDoiMsg({ text: 'Mengambil metadata dari Crossref…', tone: 'info' });
    try {
      const fetched = await fetchCrossrefByDoi(formDoi);
      setForm((prev) =>
        prev
          ? {
              ...prev,
              type: fetched.type,
              sourceType: inferSourceType(fetched),
              title: fetched.title || prev.title,
              authors: fetched.authors,
              year: fetched.year !== 't.t.' ? fetched.year : prev.year,
              containerTitle: fetched.containerTitle || '',
              volume: fetched.volume || '',
              issue: fetched.issue || '',
              page: fetched.page || '',
              publisher: fetched.publisher || '',
              publisherPlace: fetched.publisherPlace || '',
              doi: fetched.doi || formDoi.trim(),
              url: fetched.url || prev.url || '',
            }
          : prev,
      );
      setAuthorText(authorsToLines(fetched.authors));
      if (fetched.doi) setFormDoi(fetched.doi);
      setFormDoiMsg({
        text: `Data diisi otomatis: ${formatInTextAuthor(fetched)} (${fetched.year}). Periksa lalu klik Simpan.`,
        tone: 'ok',
      });
    } catch (e) {
      setFormDoiMsg({ text: (e as Error).message || 'Gagal mengambil data DOI.', tone: 'err' });
    } finally {
      setFormDoiBusy(false);
    }
  };

  const saveForm = () => {
    if (!form || !form.title.trim()) return;
    const clean = buildCleanRef(form, authorText);
    update((p) => upsertReference(p, clean));
    setForm(null);
    setFormDoiMsg(null);
    toast('Referensi disimpan');
  };

  const copyBib = async () => {
    if (!bibliography.length) {
      toast('Daftar pustaka masih kosong');
      return;
    }
    const ok = await copyText(`DAFTAR PUSTAKA\n\n${bibliography.map(formatDaftarPustakaPlainText).join('\n\n')}`);
    toast(ok ? 'Daftar Pustaka disalin ke clipboard' : 'Gagal menyalin teks');
  };

  const f = (k: keyof CslReference, label: string, placeholder = '') => (
    <Field label={label}>
      <input className={inputCls} placeholder={placeholder} value={(form?.[k] as string) || ''} onChange={(e) => setForm((x) => (x ? { ...x, [k]: e.target.value } : x))} />
    </Field>
  );

  return (
    <Drawer open={open} onClose={onClose} title={`Pustaka (${project.references.length})`} subtitle="Zotero · Crossref DOI · .ris / .bib · input manual" width="sm:w-[560px]">
      <div className="p-4 space-y-4">
        {/* Zotero */}
        <div className="p-3.5 rounded-2xl bg-ivory border border-warm space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-red-700/10 text-red-700">Zotero API v3</span>
            <h3 className="text-sm font-bold">Sinkronisasi Zotero</h3>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <select className={`${inputCls} col-span-1`} value={zType} onChange={(e) => setZType(e.target.value as 'group' | 'user')}>
              <option value="group">Group ID</option>
              <option value="user">User ID</option>
            </select>
            <input className={`${inputCls} col-span-2`} inputMode="numeric" placeholder="ID (mis. 5482910)" value={zId} onChange={(e) => setZId(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <input className={inputCls} type="password" placeholder="API Key (opsional jika koleksi publik)" value={zKey} onChange={(e) => setZKey(e.target.value)} />
            <Button variant="primary" onClick={syncZotero} disabled={zBusy}>
              {zBusy ? 'Memuat…' : 'Tarik Data'}
            </Button>
          </div>
          <p className={`text-[11px] ${zMsg ? toneCls[zMsg.tone] : 'text-ink-muted'}`}>
            {zMsg?.text ||
              (cfg?.lastSyncedAt
                ? `Terakhir sinkron: ${new Date(cfg.lastSyncedAt).toLocaleString('id-ID')}`
                : 'Masukkan Group/User ID Zotero untuk menarik pustaka kelompok. API key disimpan di perangkat ini.')}
          </p>
        </div>

        {/* DOI + file import */}
        <div
          className={`p-3.5 rounded-2xl border space-y-2.5 transition-colors ${drag ? 'bg-amber-100 border-coffee' : 'bg-ivory border-warm'}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            importFiles(e.dataTransfer.files);
          }}
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-700/10 text-amber-700">Crossref DOI</span>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-coffee/10 text-coffee">.RIS / .BIB</span>
            <h3 className="text-sm font-bold">Tambah DOI atau Impor File</h3>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <input
              className={`${inputCls} flex-1 min-w-[140px]`}
              placeholder="Tempel DOI (10.1016/j.jmmm…)"
              value={doi}
              onChange={(e) => setDoi(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addDoi()}
            />
            <Button variant="dark" onClick={addDoi} disabled={dBusy}>
              {dBusy ? '…' : '+ DOI'}
            </Button>
            <input ref={fileRef} type="file" multiple accept=".ris,.bib,application/x-research-info-systems,application/x-bibtex,text/plain" className="hidden" onChange={(e) => importFiles(e.target.files)} />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              ⬆ Impor .ris / .bib
            </Button>
          </div>
          <p className={`text-[11px] ${dMsg ? toneCls[dMsg.tone] : 'text-ink-muted'}`}>
            {dMsg?.text || 'Mendukung ekspor .ris & .bib dari Mendeley, Zotero, dan Google Scholar. Bisa juga seret-lepas file ke sini.'}
          </p>
        </div>

        {/* Manual form */}
        {form ? (
          (() => {
            const activeSourceType = inferSourceType(form);
            const previewRef = buildCleanRef(
              { ...form, title: form.title.trim() || (activeSourceType === 'scripture' ? "Al-Qur'an al-Karim" : 'Judul Referensi') },
              authorText,
            );
            const setSourcePreset = (nextSource: ReferenceSourceType) => {
              const preset = SOURCE_TYPES.find((s) => s.value === nextSource)!;
              setForm((prev) => (prev ? { ...prev, sourceType: nextSource, type: preset.cslType } : prev));
            };

            return (
              <div className="p-3.5 rounded-2xl bg-white border-2 border-coffee/40 space-y-3">
                <h3 className="text-sm font-bold">{project.references.some((r) => r.id === form.id) ? 'Edit Referensi' : 'Tambah Referensi Manual'}</h3>

                {/* Jenis Sumber preset selector */}
                <Field label="Jenis Sumber">
                  <select
                    className={inputCls}
                    value={activeSourceType}
                    onChange={(e) => setSourcePreset(e.target.value as ReferenceSourceType)}
                  >
                    {SOURCE_TYPES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </Field>

                {/* Crossref DOI Auto-Fill */}
                <div className="p-2.5 rounded-xl bg-ivory border border-warm space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-ink">Isi Otomatis via DOI (Crossref)</span>
                    <span className="text-[10px] text-ink-muted">Penulis, tahun, judul &amp; jurnal</span>
                  </div>
                  <div className="flex flex-wrap sm:flex-nowrap gap-2">
                    <input
                      className={`${inputCls} !py-1.5 text-xs flex-1 min-w-[160px]`}
                      placeholder="mis. 10.1016/j.compedu.2024..."
                      value={formDoi}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFormDoi(v);
                        setForm((prev) => (prev ? { ...prev, doi: v } : prev));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void lookupFormDoi();
                        }
                      }}
                    />
                    <Button size="sm" variant="dark" onClick={lookupFormDoi} disabled={formDoiBusy}>
                      {formDoiBusy ? 'Mengambil…' : 'Ambil Data DOI'}
                    </Button>
                  </div>
                  {formDoiMsg && <p className={`text-[11px] ${toneCls[formDoiMsg.tone]}`}>{formDoiMsg.text}</p>}
                </div>

                {/* Dynamic fields per source type */}
                {activeSourceType === 'scripture' ? (
                  <>
                    <div className="grid grid-cols-[1fr_6rem] gap-2">
                      {f('title', "Kitab / Sumber Utama", "Al-Qur'an al-Karim / Shahih al-Bukhari")}
                      {f('year', 'Tahun (opsional)', '2019')}
                    </div>
                    {f('containerTitle', 'Surah & Ayat / Kitab & Nomor Hadis', "QS. Al-'Alaq [96]: 1–5 / Kitab al-Ilm no. 71")}
                    <Field
                      label="Perawi / Penerjemah / Lembaga (opsional, satu per baris)"
                      hint="Kosongkan jika mengutip langsung mushaf atau hadis tanpa penyebutan penerjemah."
                    >
                      <textarea
                        rows={2}
                        className={inputCls}
                        value={authorText}
                        onChange={(e) => setAuthorText(e.target.value)}
                        placeholder={'{Kementerian Agama RI}\natau Imam al-Bukhari'}
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      {f('publisher', 'Penerbit / Mushaf (opsional)', "Lajnah Pentashihan Mushaf Al-Qur'an")}
                      {f('publisherPlace', 'Kota terbit (opsional)', 'Jakarta')}
                    </div>
                    {f('url', 'URL (opsional)')}
                  </>
                ) : activeSourceType === 'regulation' ? (
                  <>
                    <Field
                      label="Lembaga / Instansi Penerbit (satu per baris)"
                      hint="Contoh: Republik Indonesia atau Kementerian Pendidikan, Kebudayaan, Riset, dan Teknologi"
                    >
                      <textarea
                        rows={2}
                        className={inputCls}
                        value={authorText}
                        onChange={(e) => setAuthorText(e.target.value)}
                        placeholder={'Republik Indonesia\nKementerian Agama RI'}
                      />
                    </Field>
                    <div className="grid grid-cols-[6.5rem_1fr] gap-2">
                      {f('year', 'Tahun', '2024')}
                      {f('title', 'Judul Peraturan / Dokumen', 'Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional')}
                    </div>
                    {f('containerTitle', 'Nomor / Lembaran Resmi (opsional)', 'Lembaran Negara RI Tahun 2003 Nomor 78')}
                    <div className="grid grid-cols-2 gap-2">
                      {f('publisher', 'Instansi / Penerbit (opsional)', 'Sekretariat Negara')}
                      {f('publisherPlace', 'Kota penetapan', 'Jakarta')}
                    </div>
                    {f('url', 'URL Sumber Resmi (opsional)', 'https://peraturan.bpk.go.id/...')}
                  </>
                ) : activeSourceType === 'web' ? (
                  <>
                    <Field
                      label="Penulis / Organisasi (satu per baris)"
                      hint="Format “Nama Belakang, Nama Depan” atau “{Nama Organisasi}”"
                    >
                      <textarea
                        rows={2}
                        className={inputCls}
                        value={authorText}
                        onChange={(e) => setAuthorText(e.target.value)}
                        placeholder={'{Kementerian Agama RI}\nRahmawati, Dewi'}
                      />
                    </Field>
                    <div className="grid grid-cols-[6rem_1fr] gap-2">
                      {f('year', 'Tahun', '2025')}
                      {f('title', 'Judul Halaman / Artikel')}
                    </div>
                    {f('containerTitle', 'Nama Situs Web', 'Portal Resmi Kemenag RI')}
                    <div className="grid grid-cols-2 gap-2">
                      {f('accessedDate', 'Tanggal Akses', '7 Desember 2026')}
                      {f('url', 'URL', 'https://...')}
                    </div>
                  </>
                ) : activeSourceType === 'journal' ? (
                  <>
                    <Field
                      label="Penulis (satu per baris)"
                      hint="Format “Nama Belakang, Nama Depan”. Untuk lembaga tulis dalam kurung kurawal: {Kementerian Agama RI}"
                    >
                      <textarea
                        rows={3}
                        className={inputCls}
                        value={authorText}
                        onChange={(e) => setAuthorText(e.target.value)}
                        placeholder={'Rahmawati, Dewi\nSantoso, Budi'}
                      />
                    </Field>
                    <div className="grid grid-cols-[6rem_1fr] gap-2">
                      {f('year', 'Tahun', '2024')}
                      {f('title', 'Judul Artikel')}
                    </div>
                    {f('containerTitle', 'Nama Jurnal Ilmiah', 'Jurnal Pendidikan Islam')}
                    <div className="grid grid-cols-3 gap-2">
                      {f('volume', 'Volume', '12')}
                      {f('issue', 'Nomor / Isu', '2')}
                      {f('page', 'Halaman', '45-58')}
                    </div>
                    {f('url', 'URL (opsional)')}
                  </>
                ) : (
                  <>
                    <Field
                      label="Penulis / Editor (satu per baris)"
                      hint="Format “Nama Belakang, Nama Depan”. Untuk lembaga tulis dalam kurung kurawal: {Kementerian Agama RI}"
                    >
                      <textarea
                        rows={3}
                        className={inputCls}
                        value={authorText}
                        onChange={(e) => setAuthorText(e.target.value)}
                        placeholder={'Sugiyono\nMoleong, Lexy J.'}
                      />
                    </Field>
                    <div className="grid grid-cols-[6rem_1fr] gap-2">
                      {f('year', 'Tahun Terbit', '2024')}
                      {f('title', 'Judul Buku')}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {f('volume', 'Edisi / Vol. (opsional)', '2')}
                      {f('publisher', 'Penerbit', 'Alfabeta')}
                      {f('publisherPlace', 'Kota Terbit', 'Bandung')}
                    </div>
                    {f('url', 'URL (opsional)')}
                  </>
                )}

                {/* Live Daftar Pustaka preview */}
                <div className="rounded-xl bg-ivory border border-warm px-3 py-2 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">Pratinjau Daftar Pustaka</div>
                  <div className="kti-doc text-xs">
                    <p className="dp-entry !mb-0 !text-xs" dangerouslySetInnerHTML={{ __html: formatDaftarPustakaHTML(previewRef) }} />
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setForm(null);
                      setFormDoiMsg(null);
                    }}
                  >
                    Batal
                  </Button>
                  <Button variant="primary" disabled={!form.title.trim()} onClick={saveForm}>
                    Simpan
                  </Button>
                </div>
              </div>
            );
          })()
        ) : (
          <Button variant="secondary" className="w-full" onClick={() => openForm()}>
            + Tambah Referensi Manual (buku, jurnal, Al-Qur&apos;an/hadis, web…)
          </Button>
        )}

        {/* Library list */}
        <div className="p-3.5 rounded-2xl bg-ivory border border-warm space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="text-sm font-bold">
              Referensi Tersimpan ({project.references.length}) · <span className="text-emerald-700">{cited.size} dikutip</span>
            </h3>
            <input className={`${inputCls} sm:w-56 !py-1.5 text-xs`} placeholder="Filter pustaka…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
            {filtered.length === 0 && <div className="py-4 text-center text-xs text-ink-muted">Tidak ada referensi yang cocok.</div>}
            {filtered.map((r) => {
              const isCited = cited.has(r.id);
              return (
                <div key={r.id} className="p-2.5 rounded-xl bg-paper border border-warm flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-coffee">
                        {formatInTextAuthor(r)}
                        {r.year ? ` (${r.year})` : ''}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-ivory border border-warm text-ink-muted">
                        {SOURCE_TYPE_LABELS[inferSourceType(r)]}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${isCited ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {isCited ? `Dikutip ${citeCounts.get(r.id) || 0}×` : 'Belum dipakai'}
                      </span>
                    </div>
                    <p className="text-xs text-ink line-clamp-1 mt-0.5">{r.title}</p>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button type="button" className="px-2 py-1 rounded-lg text-[11px] font-semibold text-coffee bg-coffee-light hover:bg-warm" onClick={() => openForm(r)}>
                      Edit
                    </button>
                    <button type="button" className="px-2 py-1 rounded-lg text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100" onClick={() => del(r)}>
                      Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bibliography preview */}
        <div className="rounded-2xl border border-warm overflow-hidden">
          <div className="px-4 py-2.5 bg-ivory border-b border-warm flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold">Daftar Pustaka Otomatis</h3>
              <p className="text-[11px] text-ink-muted">Urut abjad · dkk. (3+ penulis) · dan (2 penulis) · indentasi gantung</p>
            </div>
            <Button size="sm" onClick={copyBib}>
              Salin
            </Button>
          </div>
          <div className="p-4 bg-white kti-doc">
            {bibliography.length ? (
              bibliography.map((r) => <p key={r.id} className="dp-entry" dangerouslySetInnerHTML={{ __html: formatDaftarPustakaHTML(r) }} />)
            ) : (
              <p className="dp-empty">Belum ada sitasi di dalam teks. Gunakan + Sisipkan Sitasi di editor.</p>
            )}
          </div>
        </div>
      </div>
    </Drawer>
  );
}
