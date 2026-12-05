/**
 * Pustaka drawer — Zotero Web API v3 sync, Crossref DOI, .ris/.bib import,
 * manual entry, searchable library list, and copyable Daftar Pustaka.
 */
import { useMemo, useRef, useState } from 'react';
import type { CslReference } from '../types/kti';
import { useProject } from '../state/ProjectContext';
import { addReferences, removeReference, setZoteroConfig, upsertReference } from '../state/projectOps';
import {
  authorsToLines,
  compileBibliography,
  fetchCrossrefByDoi,
  fetchZoteroLibrary,
  formatDaftarPustakaHTML,
  formatDaftarPustakaPlainText,
  formatInTextAuthor,
  mergeReferences,
  parseAuthorLines,
  parseReferenceFile,
} from '../utils/citationEngine';
import { collectCitedIds } from '../compiler/compileDocument';
import { copyText, uid } from '../utils/html';
import { Button, Drawer, Field, inputCls, useToast } from './ui';

type Msg = { text: string; tone: 'info' | 'ok' | 'err' } | null;
const toneCls = { info: 'text-coffee', ok: 'text-emerald-700 font-semibold', err: 'text-red-700 font-semibold' };

const TYPES: [CslReference['type'], string][] = [
  ['article-journal', 'Artikel jurnal'],
  ['book', 'Buku / laporan'],
  ['chapter', 'Bab dalam buku'],
  ['paper-conference', 'Prosiding'],
  ['thesis', 'Skripsi / tesis'],
  ['webpage', 'Halaman web'],
];

const emptyRef = (): CslReference => ({ id: uid('man'), type: 'article-journal', title: '', authors: [], year: '' });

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
    const ref = r ? { ...r } : emptyRef();
    setForm(ref);
    setAuthorText(authorsToLines(ref.authors));
  };

  const saveForm = () => {
    if (!form || !form.title.trim()) return;
    const authors = parseAuthorLines(authorText);
    const clean: CslReference = Object.fromEntries(
      Object.entries({ ...form, authors: authors.length ? authors : [{ family: 'Anonim', literal: 'Anonim' }], year: form.year.trim() || 't.t.' }).filter(
        ([, v]) => v !== '' && v !== undefined,
      ),
    ) as unknown as CslReference;
    update((p) => upsertReference(p, clean));
    setForm(null);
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
          <div className="p-3.5 rounded-2xl bg-white border-2 border-coffee/40 space-y-3">
            <h3 className="text-sm font-bold">{project.references.some((r) => r.id === form.id) ? 'Edit Referensi' : 'Referensi Manual'}</h3>
            <Field label="Jenis sumber">
              <select className={inputCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as CslReference['type'] })}>
                {TYPES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Penulis (satu per baris)" hint="Format “Nama Belakang, Nama Depan”. Untuk lembaga tulis dalam kurung kurawal: {Kementerian Agama RI}">
              <textarea rows={3} className={inputCls} value={authorText} onChange={(e) => setAuthorText(e.target.value)} placeholder={'Rahmawati, Dewi\nSantoso, Budi'} />
            </Field>
            <div className="grid grid-cols-[6rem_1fr] gap-2">
              {f('year', 'Tahun', '2024')}
              {f('title', 'Judul')}
            </div>
            {f('containerTitle', form.type === 'thesis' ? 'Jenis karya (Skripsi/Tesis)' : form.type === 'webpage' ? 'Nama situs' : 'Nama jurnal / buku / prosiding')}
            <div className="grid grid-cols-3 gap-2">
              {f('volume', 'Volume')}
              {f('issue', 'Nomor')}
              {f('page', 'Halaman', '45-53')}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {f('publisher', form.type === 'thesis' ? 'Institusi' : 'Penerbit')}
              {f('publisherPlace', 'Kota terbit')}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {f('doi', 'DOI')}
              {f('accessedDate', 'Tanggal akses', '4 April 2026')}
            </div>
            {f('url', 'URL')}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setForm(null)}>
                Batal
              </Button>
              <Button variant="primary" disabled={!form.title.trim()} onClick={saveForm}>
                Simpan
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" className="w-full" onClick={() => openForm()}>
            + Tambah Referensi Manual (buku, web, skripsi…)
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
                        {formatInTextAuthor(r)} ({r.year})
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
