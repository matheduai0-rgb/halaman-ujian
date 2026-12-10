// Mengubah soal/*.xml (Moodle) menjadi public/data/*.json untuk halaman.
//
//   node scripts/convert.ts
//
// - Mode "ujian": kunci jawaban TIDAK ikut ditulis.
// - "sandi": true  → soal dienkripsi. Sandi diambil dari variabel lingkungan
//   SANDI_<ID> (huruf besar, "-" jadi "_"), mis. SANDI_TES_KEMAMPUAN_DASAR.
//   Umumkan sandi ini kepada peserta saat ujian dimulai.

import { writeFileSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { filesOf, loadEntries, loadQuestions, outDir } from "./moodle.ts";
import { encryptJSON, normalizePassword, weakPassword } from "../src/crypto.ts";
import type { Formulas, Question, Quiz, QuizMeta } from "../src/types.ts";
import { leakWarnings } from "./bocor.ts";
import { createHash } from "node:crypto";

const sandiVar = (id: string) => `SANDI_${id.toUpperCase().replace(/-/g, "_")}`;

// PRATINJAU=1 → uji coba lokal: ujian dibuka 30 detik dari sekarang (durasi tetap),
// sandi "PRATINJAU". Data ini ditandai dan DITOLAK oleh workflow GitHub Pages.
const PRATINJAU = !!process.env.PRATINJAU;
const t0 = Date.now() + 30_000;

const entries = loadEntries();

// Periksa semua sandi DULU, sebelum folder data dikosongkan (agar data lama tidak hilang bila gagal).
const passwords = new Map<string, string>();
for (const e of entries.filter((x) => x.sandi)) {
  const env = PRATINJAU ? "PRATINJAU" : process.env[sandiVar(e.id)];
  if (!env) throw new Error(`${e.id}: "sandi": true, tetapi variabel ${sandiVar(e.id)} belum diisi. Buat sandi kuat dengan: npm run sandi`);
  const pw = normalizePassword(env);
  const weak = PRATINJAU ? null : weakPassword(pw);
  if (weak) throw new Error(`${e.id}: sandi di ${sandiVar(e.id)} terlalu lemah (${weak}). Buat sandi kuat dengan: npm run sandi`);
  passwords.set(e.id, pw);
}
// Kosongkan isi folder (bukan folder-nya) agar server Vite yang sedang jalan tetap melihatnya.
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) rmSync(join(outDir, f), { recursive: true, force: true });

const index: QuizMeta[] = [];
for (const e of entries) {
  for (const t of [e.opensAt, e.closesAt])
    if (t && isNaN(Date.parse(t))) throw new Error(`${e.id}: waktu "${t}" tidak valid (pakai format 2026-12-14T08:00:00+07:00)`);

  const questions = loadQuestions(e, e.mode === "latihan");
  if (e.mode === "ujian") {
    // Pastikan tidak ada jawaban soal Formulas yang bisa dihitung dari data yang terbit.
    const full = loadQuestions(e, true).filter((q): q is Formulas => q.type === "formulas");
    for (const w of leakWarnings(e.id, full, questions)) console.warn(`  ! ${w}`);
  }
  const versi = createHash("sha256").update(JSON.stringify(questions)).digest("hex").slice(0, 12);
  const meta: QuizMeta = {
    id: e.id,
    title: e.title,
    mode: e.mode,
    essayMode: e.essayMode ?? "kertas",
    opensAt: PRATINJAU && e.opensAt ? new Date(t0).toISOString() : e.opensAt,
    closesAt:
      PRATINJAU && e.opensAt && e.closesAt
        ? new Date(t0 + Date.parse(e.closesAt) - Date.parse(e.opensAt)).toISOString()
        : e.closesAt,
    ...(PRATINJAU ? { pratinjau: true } : {}),
    formUrl: e.formUrl,
    petunjuk: e.petunjuk,
    count: questions.length,
    versi,
  };
  let quiz: Quiz = { ...meta, questions };
  if (e.sandi) {
    const pw = passwords.get(e.id)!;
    quiz = { ...meta, encrypted: await encryptJSON(questions as Question[], pw) };
  }
  writeFileSync(join(outDir, `${e.id}.json`), JSON.stringify(quiz));
  index.push(meta);
  console.log(
    `✓ ${filesOf(e).join(" + ")} → data/${e.id}.json (${questions.length} soal, ${e.mode}` +
      (e.sandi ? ", terenkripsi" : "") + (PRATINJAU ? ", PRATINJAU" : "") + ")",
  );
}
writeFileSync(join(outDir, "index.json"), JSON.stringify(index, null, 2));
