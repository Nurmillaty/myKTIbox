/**
 * "Identitas Penelitian" drawer — populates ProjectMetadata (live, autosaved)
 * and syncs normalized advisor/student email arrays for Firestore queries.
 */
import type { Honorific, ProjectMetadata, StudentAuthor } from '../types/kti';
import { useProject } from '../state/ProjectContext';
import { setMetadata } from '../state/projectOps';
import { DEFAULT_INSTITUTION, randomAdvisorCode, randomGroupCode } from '../data/defaultProject';
import { copyText, formatIndonesianDate, uid } from '../utils/html';
import { Button, Drawer, Field, inputCls, useToast } from './ui';

const MAX_THANKS = 7;

const HONORIFIC_OPTIONS: { value: Honorific; label: string }[] = [
  { value: 'Ustadz', label: 'Ustadz' },
  { value: 'Ustadzah', label: 'Ustadzah' },
  { value: 'Bapak', label: 'Bapak' },
  { value: 'Ibu', label: 'Ibu' },
  { value: '', label: 'Tanpa' },
];

export default function MetadataDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, update, resolvedRole } = useProject();
  const toast = useToast();
  const m = project.metadata;
  const readOnly = !resolvedRole.canEditMetadata;
  const set = (patch: Partial<ProjectMetadata>) => update((p) => setMetadata(p, patch));
  const setAuthor = (id: string, patch: Partial<StudentAuthor>) =>
    set({ authors: m.authors.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
  const extraSlots = MAX_THANKS - 3;

  const copyCode = async (label: string, code: string) => {
    const ok = await copyText(code);
    toast(ok ? `${label} (${code}) disalin` : `Gagal menyalin ${label}`);
  };

  return (
    <Drawer open={open} onClose={onClose} title="Identitas Penelitian" subtitle="Mengisi Sampul, Kata Pengantar, dan akses tim secara otomatis." width="sm:w-[540px]">
      <div className="p-4 space-y-5">
        {readOnly && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Mode {resolvedRole.badge}: identitas hanya dapat dilihat.
          </p>
        )}

        {/* Copyable join codes stay clickable even in read-only advisor mode */}
        <section className="space-y-3 rounded-xl border border-warm bg-ivory/70 p-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-coffee">Kode Akses Tim (Firestore)</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Kode Kelompok (Siswa)" hint="Untuk anggota siswa (dapat disesuaikan, mis. KTI-01).">
              <div className="flex gap-1.5">
                <input
                  disabled={readOnly}
                  className={`${inputCls} font-mono tracking-wider uppercase`}
                  maxLength={12}
                  placeholder="mis. KTI-01"
                  value={m.groupCode}
                  onChange={(e) => set({ groupCode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) })}
                />
                <Button size="sm" onClick={() => copyCode('Kode Kelompok', m.groupCode)} title="Salin Kode Kelompok">
                  Salin
                </Button>
                {!readOnly && (
                  <Button size="sm" variant="ghost" onClick={() => set({ groupCode: randomGroupCode() })} title="Acak ulang">
                    ↻
                  </Button>
                )}
              </div>
            </Field>
            <Field label="Kode Pembimbing" hint="Untuk gabung Pembimbing (dapat disesuaikan, mis. PB-01).">
              <div className="flex gap-1.5">
                <input
                  disabled={readOnly}
                  className={`${inputCls} font-mono tracking-wider uppercase`}
                  maxLength={12}
                  placeholder="mis. PB-01"
                  value={m.advisorCode}
                  onChange={(e) => set({ advisorCode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) })}
                />
                <Button size="sm" onClick={() => copyCode('Kode Pembimbing', m.advisorCode)} title="Salin Kode Pembimbing">
                  Salin
                </Button>
                {!readOnly && (
                  <Button size="sm" variant="ghost" onClick={() => set({ advisorCode: randomAdvisorCode() })} title="Acak ulang">
                    ↻
                  </Button>
                )}
              </div>
            </Field>
          </div>
          <div className="text-[11px] text-ink-muted flex flex-wrap gap-x-3 gap-y-1">
            <span>
              <strong>advisorEmails:</strong> {project.advisorEmails.length ? project.advisorEmails.join(', ') : '—'}
            </span>
            <span>
              <strong>studentEmails:</strong> {project.studentEmails.length ? project.studentEmails.join(', ') : '—'}
            </span>
          </div>
        </section>

        <fieldset disabled={readOnly} className="space-y-5">
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-coffee">Dokumen</h3>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['PROPOSAL', 'PROPOSAL', 'BAB I–III'],
                  ['LAPORAN_HASIL', 'LAPORAN HASIL', 'BAB I–V'],
                ] as const
              ).map(([val, label, hint]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => set({ docKind: val })}
                  className={`text-left px-3 py-2.5 rounded-xl border transition ${m.docKind === val ? 'border-coffee bg-coffee-light ring-2 ring-coffee/20' : 'border-warm bg-paper'}`}
                >
                  <div className="text-xs font-bold">{label}</div>
                  <div className="text-[11px] text-ink-muted">{hint}</div>
                </button>
              ))}
            </div>
            <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl border border-warm bg-paper cursor-pointer select-none">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-warm accent-coffee cursor-pointer"
                checked={!!m.includeApprovalPage}
                onChange={(e) => set({ includeApprovalPage: e.target.checked })}
              />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-ink">Sertakan Lembar Pengesahan</span>
                <span className="block text-[11px] text-ink-muted">
                  Tampil sebagai halaman Romawi pertama (i) sebelum Kata Pengantar dan otomatis masuk Daftar Isi.
                </span>
              </span>
            </label>
            <Field label="Judul penelitian" hint="Ditulis KAPITAL otomatis di sampul.">
              <textarea rows={3} className={inputCls} value={m.title} onChange={(e) => set({ title: e.target.value })} />
            </Field>
            <Field label="Kompetisi / konteks" hint="Dipakai di Kata Pengantar: “…disusun untuk mengikuti …”">
              <input className={inputCls} value={m.competitionOrContext} onChange={(e) => set({ competitionOrContext: e.target.value })} />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Tahun">
                <input className={inputCls} inputMode="numeric" value={m.year} onChange={(e) => set({ year: e.target.value })} />
              </Field>
              <Field label="Kota">
                <input className={inputCls} value={m.city} onChange={(e) => set({ city: e.target.value })} />
              </Field>
              <Field label="Tanggal">
                <input className={inputCls} value={m.dateString} onChange={(e) => set({ dateString: e.target.value })} />
              </Field>
            </div>
            <button type="button" className="text-[11px] font-semibold text-coffee hover:underline" onClick={() => set({ dateString: formatIndonesianDate() })}>
              Isi tanggal hari ini
            </button>
            <Field label="Institusi">
              <div className="flex gap-2">
                <input className={inputCls} value={m.institution} onChange={(e) => set({ institution: e.target.value })} />
                {m.institution !== DEFAULT_INSTITUTION && (
                  <Button size="sm" onClick={() => set({ institution: DEFAULT_INSTITUTION })}>
                    Default
                  </Button>
                )}
              </div>
            </Field>
          </section>

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-coffee">Penulis (Oleh:)</h3>
              <Button size="sm" variant="outline" onClick={() => set({ authors: [...m.authors, { id: uid('stu'), name: '', nisn: '', email: '' }] })}>
                + Penulis
              </Button>
            </div>
            {m.authors.map((a, i) => {
              const nisnBad = a.nisn && !/^\d{10}$/.test(a.nisn);
              return (
                <div key={a.id} className="space-y-1.5 rounded-xl border border-warm/80 bg-paper p-2.5">
                  <div className="grid grid-cols-[1fr_9rem_auto] gap-2 items-start">
                    <input className={inputCls} placeholder={`Nama penulis ${i + 1}`} value={a.name} onChange={(e) => setAuthor(a.id, { name: e.target.value })} />
                    <div>
                      <input
                        className={`${inputCls} font-mono ${nisnBad ? '!border-amber-500' : ''}`}
                        placeholder="NISN"
                        inputMode="numeric"
                        value={a.nisn}
                        onChange={(e) => setAuthor(a.id, { nisn: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                      />
                      {nisnBad && <span className="text-[10px] text-amber-700">NISN 10 digit</span>}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={m.authors.length <= 1}
                      onClick={() => set({ authors: m.authors.filter((x) => x.id !== a.id) })}
                      aria-label="Hapus penulis"
                    >
                      ✕
                    </Button>
                  </div>
                  <input
                    type="email"
                    className={`${inputCls} text-xs`}
                    placeholder={`Email siswa ${i + 1} (opsional, disinkronkan ke studentEmails)`}
                    value={a.email || ''}
                    onChange={(e) => setAuthor(a.id, { email: e.target.value })}
                  />
                </div>
              );
            })}
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-coffee">Pembimbing & Ucapan Terima Kasih</h3>
            <p className="text-[11px] text-ink-muted -mt-1">
              Sapaan tampil di Kata Pengantar; Lembar Pengesahan hanya memakai nama & gelar formal.
            </p>
            <div className="space-y-2 rounded-xl border border-warm/80 bg-paper p-2.5">
              <div className="grid grid-cols-[6.5rem_1fr] gap-2">
                <Field label="Sapaan">
                  <select
                    className={inputCls}
                    value={m.principalHonorific ?? 'Ustadz'}
                    onChange={(e) => set({ principalHonorific: e.target.value as Honorific })}
                  >
                    {HONORIFIC_OPTIONS.map((o) => (
                      <option key={o.value || 'none'} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="1. Kepala Madrasah (Nama & Gelar)">
                  <input
                    className={inputCls}
                    placeholder="Nur Millaty Abadiah, M.Si"
                    value={m.principalName}
                    onChange={(e) => set({ principalName: e.target.value })}
                  />
                </Field>
              </div>
              <Field label="NIP / NUPTK Kepala Madrasah (opsional)">
                <input
                  className={`${inputCls} font-mono text-xs`}
                  placeholder="mis. 197805122005011002"
                  value={m.principalNip || ''}
                  onChange={(e) => set({ principalNip: e.target.value })}
                />
              </Field>
            </div>
            <div className="space-y-2 rounded-xl border border-warm/80 bg-paper p-2.5">
              <div className="grid grid-cols-[6.5rem_1fr] gap-2">
                <Field label="Sapaan">
                  <select
                    className={inputCls}
                    value={m.advisor1Honorific ?? 'Ustadz'}
                    onChange={(e) => set({ advisor1Honorific: e.target.value as Honorific })}
                  >
                    {HONORIFIC_OPTIONS.map((o) => (
                      <option key={o.value || 'none'} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="2. Pembimbing I (Nama & Gelar)">
                  <input
                    className={inputCls}
                    placeholder="Nur Millaty Abadiah, M.Si"
                    value={m.advisor1Name}
                    onChange={(e) => set({ advisor1Name: e.target.value })}
                  />
                </Field>
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <Field label="Email Pembimbing I">
                  <input
                    type="email"
                    className={inputCls}
                    placeholder="pembimbing1@madrasah.sch.id"
                    value={m.advisor1Email}
                    onChange={(e) => set({ advisor1Email: e.target.value })}
                  />
                </Field>
                <Field label="NIP / NUPTK (opsional)">
                  <input
                    className={`${inputCls} font-mono text-xs`}
                    placeholder="mis. 198203102009011004"
                    value={m.advisor1Nip || ''}
                    onChange={(e) => set({ advisor1Nip: e.target.value })}
                  />
                </Field>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-warm/80 bg-paper p-2.5">
              <div className="grid grid-cols-[6.5rem_1fr] gap-2">
                <Field label="Sapaan">
                  <select
                    className={inputCls}
                    value={m.advisor2Honorific ?? 'Ustadzah'}
                    onChange={(e) => set({ advisor2Honorific: e.target.value as Honorific })}
                  >
                    {HONORIFIC_OPTIONS.map((o) => (
                      <option key={o.value || 'none'} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="3. Pembimbing II (Nama & Gelar)">
                  <input
                    className={inputCls}
                    placeholder="Nur Millaty Abadiah, M.Si"
                    value={m.advisor2Name}
                    onChange={(e) => set({ advisor2Name: e.target.value })}
                  />
                </Field>
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <Field label="Email Pembimbing II">
                  <input
                    type="email"
                    className={inputCls}
                    placeholder="pembimbing2@madrasah.sch.id"
                    value={m.advisor2Email}
                    onChange={(e) => set({ advisor2Email: e.target.value })}
                  />
                </Field>
                <Field label="NIP / NUPTK (opsional)">
                  <input
                    className={`${inputCls} font-mono text-xs`}
                    placeholder="mis. 198907152015032001"
                    value={m.advisor2Nip || ''}
                    onChange={(e) => set({ advisor2Nip: e.target.value })}
                  />
                </Field>
              </div>
            </div>
            {m.customAcknowledgments.map((t, i) => (
              <Field key={i} label={`${i + 4}. Ucapan tambahan`}>
                <div className="flex gap-2">
                  <input
                    className={inputCls}
                    value={t}
                    onChange={(e) => set({ customAcknowledgments: m.customAcknowledgments.map((x, j) => (j === i ? e.target.value : x)) })}
                  />
                  <Button size="sm" variant="ghost" onClick={() => set({ customAcknowledgments: m.customAcknowledgments.filter((_, j) => j !== i) })}>
                    ✕
                  </Button>
                </div>
              </Field>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={m.customAcknowledgments.length >= extraSlots}
              onClick={() => set({ customAcknowledgments: [...m.customAcknowledgments, ''] })}
            >
              + Ucapan ({m.customAcknowledgments.length}/{extraSlots})
            </Button>
            <p className="text-[11px] text-ink-muted">Daftar terima kasih bernomor 1–{MAX_THANKS}: tiga butir otomatis + maksimal {extraSlots} ucapan tambahan (orang tua, lembaga, teman).</p>
          </section>
        </fieldset>
      </div>
    </Drawer>
  );
}
