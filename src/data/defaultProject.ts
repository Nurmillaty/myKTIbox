/**
 * Factory for a fresh project (with illustrative sample content so every
 * feature — citations, KaTeX, tables, Arabic, transcripts, Level 4 — is visible).
 */
import type { KtiProject, ProjectMetadata, SectionNode } from '../types/kti';
import { SAMPLE_REFERENCES } from '../utils/citationEngine';
import { blockMathHtml, formatIndonesianDate, inlineMathHtml, nowIso, uid } from '../utils/html';
import { normalizeNumbering, tableHtml } from '../utils/numbering';
import { buildDefaultTree, makeSection, recomputePrefixes } from '../utils/tree';

export const DEFAULT_INSTITUTION = 'MADRASAH ALIYAH ALIF LAAM MIIM SURABAYA';

export function randomGroupCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export function randomAdvisorCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `PB-${num}`;
}

export function defaultMetadata(): ProjectMetadata {
  const now = new Date();
  return {
    docKind: 'LAPORAN_HASIL',
    institution: DEFAULT_INSTITUTION,
    title: "Pengaruh Pembiasaan Tadarus Al-Qur'an terhadap Konsentrasi Belajar Siswa",
    competitionOrContext: 'kompetisi MYRES 2026 pada bidang Ilmu Keagamaan Islam (IKI)',
    year: String(now.getFullYear()),
    city: 'Surabaya',
    dateString: formatIndonesianDate(now),
    groupCode: randomGroupCode(),
    advisorCode: randomAdvisorCode(),
    authors: [
      { id: uid('stu'), name: 'Ahmad Fauzan', nisn: '0081234567', email: 'ahmad.fauzan@aliflaammiim.sch.id' },
      { id: uid('stu'), name: 'Siti Nur Azizah', nisn: '0087654321', email: 'siti.azizah@aliflaammiim.sch.id' },
    ],
    principalHonorific: 'Ustadz',
    principalName: 'Kepala Madrasah',
    principalNip: '',
    advisor1Honorific: 'Ustadz',
    advisor1Name: 'H. M. Arifin, M.Pd.',
    advisor1Email: 'pembimbing1@aliflaammiim.sch.id',
    advisor1Nip: '',
    advisor2Honorific: 'Ustadzah',
    advisor2Name: 'Nurul Hidayah, M.Si.',
    advisor2Email: 'pembimbing2@aliflaammiim.sch.id',
    advisor2Nip: '',
    includeApprovalPage: true,
    customAcknowledgments: [
      'Kedua orang tua penulis yang senantiasa memberikan doa, dukungan moral, dan material',
      'Bapak dan Ibu guru Madrasah Aliyah Alif Laam Miim Surabaya yang telah membimbing selama proses penelitian',
      'Teman-teman kelas XI yang telah bersedia menjadi responden penelitian',
      'Semua pihak yang tidak dapat penulis sebutkan satu per satu',
    ],
  };
}

const SAMPLE_REV_ID = 'rev_sample1';

const SAMPLE_CONTENT: Record<string, string> = {
  abstrak:
    '<p class="abstrak-text">Penelitian ini bertujuan untuk mengetahui pengaruh pembiasaan tadarus Al-Qur\'an sebelum pembelajaran terhadap konsentrasi belajar siswa. Penelitian menggunakan pendekatan kuantitatif dengan desain survei terhadap 64 siswa kelas XI. Data dikumpulkan melalui angket dan wawancara, kemudian dianalisis secara deskriptif persentase. Hasil penelitian menunjukkan bahwa siswa yang rutin mengikuti tadarus memiliki tingkat konsentrasi yang lebih tinggi dibandingkan siswa yang jarang mengikutinya.</p>' +
    '<p class="kata-kunci"><strong>Kata Kunci:</strong> tadarus Al-Qur\'an, konsentrasi belajar, madrasah aliyah</p>',
  'bab-1': '',
  'bab-1-1':
    '<p>Al-Qur\'an merupakan pedoman hidup umat Islam yang dianjurkan untuk dibaca setiap hari. Perintah membaca menjadi wahyu pertama yang diturunkan kepada Nabi Muhammad SAW sebagaimana termaktub dalam surah Al-\'Alaq ayat 1.</p>' +
    '<blockquote dir="rtl" lang="ar">اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ</blockquote>' +
    '<p><cite data-ref-id="ref_kemenag2019" data-mode="narrative">Kementerian Agama RI (2019)</cite> menerjemahkan ayat tersebut sebagai perintah untuk membaca dengan menyebut nama Tuhan yang menciptakan. <mark data-rev-id="' +
    SAMPLE_REV_ID +
    '">Pembiasaan membaca Al-Qur\'an secara rutin diyakini dapat menenangkan hati dan meningkatkan fokus siswa</mark> dalam mengikuti kegiatan belajar di kelas.</p>' +
    '<p>Di Madrasah Aliyah Alif Laam Miim Surabaya, kegiatan tadarus dilaksanakan setiap pagi selama lima belas menit sebelum jam pelajaran pertama dimulai. Namun, belum ada kajian yang mengukur secara sistematis pengaruh kegiatan tersebut terhadap konsentrasi belajar siswa. Oleh karena itu, penelitian ini menggunakan pendekatan kuantitatif yang memungkinkan pengukuran secara objektif <cite data-ref-id="ref_sugiyono2019" data-mode="parenthetical">(Sugiyono, 2019)</cite>.</p>',
  'bab-1-2':
    '<p>Berdasarkan latar belakang di atas, rumusan masalah dalam penelitian ini adalah sebagai berikut.</p><ol><li>Bagaimana pelaksanaan pembiasaan tadarus Al-Qur\'an di Madrasah Aliyah Alif Laam Miim Surabaya?</li><li>Bagaimana pengaruh pembiasaan tadarus Al-Qur\'an terhadap konsentrasi belajar siswa?</li></ol>',
  'bab-3-5':
    '<p>Data angket dianalisis menggunakan teknik deskriptif persentase. Persentase tiap kategori dihitung dengan rumus berikut, dengan ' +
    inlineMathHtml('f') +
    ' adalah frekuensi jawaban dan ' +
    inlineMathHtml('N') +
    ' adalah jumlah responden.</p>' +
    blockMathHtml('P = \\frac{f}{N} \\times 100\\%') +
    '<p>Kategori konsentrasi kemudian ditentukan berdasarkan rentang skor rata-rata ' +
    inlineMathHtml('\\bar{x} = \\frac{\\sum x_i}{n}') +
    ' yang diperoleh setiap responden.</p>',
  'bab-4-1':
    '<p>Hasil angket konsentrasi belajar dari 64 responden disajikan pada tabel berikut.</p>' +
    tableHtml('Distribusi Tingkat Konsentrasi Belajar Siswa', 3, 3, true)
      .replace('<th>Kolom 1</th><th>Kolom 2</th><th>Kolom 3</th>', '<th>Kategori</th><th>Frekuensi</th><th>Persentase</th>')
      .replace(
        /<tbody>.*<\/tbody>/,
        '<tbody><tr><td>Tinggi</td><td>38</td><td>59,4%</td></tr><tr><td>Sedang</td><td>21</td><td>32,8%</td></tr><tr><td>Rendah</td><td>5</td><td>7,8%</td></tr></tbody>',
      ),
  'bab-4-2':
    '<p>Hasil penelitian menunjukkan bahwa sebagian besar siswa berada pada kategori konsentrasi tinggi. Temuan ini diperkuat oleh hasil wawancara dengan siswa dan guru pembina tadarus.</p>',
  'lampiran-2':
    '<div class="transcript-line" data-speaker="P">Bagaimana perasaan Anda setelah mengikuti tadarus pagi?</div>' +
    '<div class="transcript-line" data-speaker="N">Hati saya terasa lebih tenang, jadi lebih mudah fokus saat pelajaran pertama dimulai.</div>' +
    '<div class="transcript-line" data-speaker="P">Apakah ada kendala selama mengikuti kegiatan tersebut?</div>' +
    '<div class="transcript-line" data-speaker="N">Kadang saya datang terlambat sehingga tidak mengikuti dari awal.</div>',
};

const SAMPLE_STATUS: Record<string, SectionNode['status']> = {
  'bab-1-1': 'REVISI',
  'bab-1-2': 'DISETUJUI',
  'bab-1-3': 'DISETUJUI',
  'bab-1-4': 'MENUNGGU_REVIEW',
  'bab-1-4-1': 'DISETUJUI',
  'bab-1-4-2': 'DRAF',
};

export function createDefaultProject(withSamples = true): KtiProject {
  let sections = buildDefaultTree();
  if (withSamples) {
    sections = sections.map((s) => ({
      ...s,
      contentHtml: SAMPLE_CONTENT[s.id] ?? s.contentHtml,
      status: SAMPLE_STATUS[s.id] ?? s.status,
    }));
    // Level 4 (unindexed) subheading inside BAB IV › B. Pembahasan
    const l4 = makeSection({
      id: 'bab-4-2-l4a',
      parentId: 'bab-4-2',
      title: 'Ketenangan Hati sebagai Prasyarat Fokus',
      level: 4,
      zone: 'BODY_ARABIC',
      indexedInToc: false,
      contentHtml:
        '<p>Sebanyak 59,4% responden berada pada kategori konsentrasi tinggi. Hal ini menunjukkan bahwa ketenangan hati yang diperoleh dari membaca Al-Qur\'an berperan sebagai prasyarat bagi siswa untuk memusatkan perhatian pada materi pelajaran.</p>',
    });
    const idx = sections.findIndex((s) => s.id === 'bab-4-2');
    sections.splice(idx + 1, 0, l4);
    sections = recomputePrefixes(sections);
  } else {
    sections = sections.map((s) =>
      s.id === 'abstrak'
        ? { ...s, contentHtml: '<p class="abstrak-text"></p><p class="kata-kunci"><strong>Kata Kunci:</strong> </p>' }
        : s,
    );
  }

  const meta = defaultMetadata();
  const project: KtiProject = {
    id: uid('kti'),
    schemaVersion: 1,
    updatedAt: nowIso(),
    metadata: meta,
    advisorEmails: [meta.advisor1Email, meta.advisor2Email].filter(Boolean),
    studentEmails: meta.authors.map((a) => (a.email || '').trim().toLowerCase()).filter(Boolean),
    references: withSamples ? SAMPLE_REFERENCES.map((r) => ({ ...r, authors: r.authors.map((a) => ({ ...a })) })) : [],
    sections,
    revisions: withSamples
      ? [
          {
            id: SAMPLE_REV_ID,
            sectionId: 'bab-1-1',
            highlightedText: "Pembiasaan membaca Al-Qur'an secara rutin diyakini dapat menenangkan hati dan meningkatkan fokus siswa",
            comment: 'Klaim ini perlu didukung sitasi dari penelitian terdahulu. Tambahkan minimal satu sumber jurnal.',
            reviewerLabel: meta.advisor1Name,
            reviewerBadge: 'Pembimbing 1',
            createdAt: nowIso(),
            resolved: false,
          },
        ]
      : [],
    attachments: {},
  };
  return normalizeNumbering(project);
}
