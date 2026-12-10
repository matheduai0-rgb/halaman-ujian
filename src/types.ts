// Format JSON yang dihasilkan scripts/convert.ts dari XML Moodle
// dan dibaca oleh halaman. Field "key*" hanya ada pada mode "latihan".

export type Mode = "latihan" | "ujian";
export type EssayMode = "kertas" | "ketik";

interface Base {
  id: string;
  name: string;
  category: string;
  html: string; // teks soal (HTML + LaTeX \( \) / \[ \])
  grade: number;
  feedback?: string;
}

export interface MultiChoice extends Base {
  type: "multichoice";
  single: boolean;
  shuffle: boolean;
  options: string[];
  keyFractions?: number[]; // 0..1 per opsi
}

export interface Numerical extends Base {
  type: "numerical";
  key?: { value: number; tolerance: number; fraction: number }[];
}

export interface ShortAnswer extends Base {
  type: "shortanswer";
  key?: { text: string; fraction: number }[];
  caseSensitive?: boolean;
}

export interface Matching extends Base {
  type: "matching";
  items: string[]; // HTML sub-soal
  choices: string[]; // pilihan jawaban (sudah diacak, termasuk pengecoh)
  key?: number[]; // indeks choices yang benar untuk tiap item
}

export interface Essay extends Base {
  type: "essay";
  lines: number;
}

/** Satu bagian (part) soal Formulas. Hanya yang perlu untuk tampilan. */
export interface FormulasPart {
  placeholder: string; // "#1" bila dirujuk {#1} di teks soal, "" bila ditaruh di akhir
  html: string; // subqtext; kotak isian {_0}, {_1}, …, satuan {_u}
  answerType: 0 | 10 | 100 | 1000; // bilangan | numerik | formula numerik | formula aljabar
  numBox: number;
  vars1: string; // variabel lokal (dipangkas: hanya yang dipakai di teks)
  unit: string; // satuan (postunit), "" bila tanpa satuan
  mark: number;
}

/** Kunci soal Formulas: TIDAK PERNAH ikut terbit pada mode ujian. */
export interface FormulasKey {
  varsGlobal: string; // lengkap, tanpa pemangkasan
  parts: {
    vars1: string;
    answer: string;
    vars2: string;
    correctness: string;
    unitPenalty: number;
    ruleId: number;
    feedback?: string;
  }[];
}

export interface Formulas extends Base {
  type: "formulas";
  varsRandom: string;
  varsGlobal: string; // dipangkas: hanya yang dipakai di teks
  parts: FormulasPart[];
  key?: FormulasKey;
}

export type Question = MultiChoice | Numerical | ShortAnswer | Matching | Essay | Formulas;

/** Data kuis yang tidak rahasia (tampil sebelum soal dibuka). */
export interface QuizMeta {
  id: string;
  title: string;
  mode: Mode;
  essayMode: EssayMode;
  opensAt?: string;
  closesAt?: string;
  formUrl?: string;
  petunjuk?: string[]; // baris petunjuk tambahan
  pratinjau?: boolean; // data uji coba lokal, tidak boleh diterbitkan
  count: number;
  versi?: string; // sidik isi kuis (SHA-256 singkat), dibuat oleh convert.ts
}

export interface Encrypted {
  v?: number; // versi format (2 = PBKDF2 600k)
  iter?: number; // iterasi PBKDF2 (tidak ada = 250.000, format lama)
  salt: string; // base64
  iv: string;
  data: string;
}

/** Isi public/data/<id>.json: soal terbuka, atau terenkripsi dengan sandi. */
export interface Quiz extends QuizMeta {
  questions?: Question[];
  encrypted?: Encrypted;
}

/** Lembar jawaban yang disimpan di browser. */
export interface AnswerSheet {
  kuis: string;
  peserta: { nama: string; nim: string };
  waktu?: string;
  ans: Record<string, Answer>;
}
/** Formulas: kunci "<part>_<kotak>" dan "<part>_u" (satuan), nilainya teks ketikan peserta. */
export type FormulasAnswer = Record<string, string>;
export type Answer = number | number[] | (number | null)[] | string | FormulasAnswer;

/** Isi "kode jawaban" yang dikirim peserta ke Google Form (lihat src/jawaban.ts). */
export interface Submission {
  v: 1;
  kuis: string;
  versi: string; // sidik data kuis (agar ketahuan bila soal diubah setelah dikerjakan)
  nomor: string;
  nama: string;
  hashVarian: string; // sidik nilai variabel acak peserta ini ("" bila tanpa soal Formulas)
  waktu: string; // ISO, jam server saat kode dibuat
  ans: Record<string, Answer>;
}
