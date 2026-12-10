// Memeriksa situs yang sudah terbit (GitHub Pages) terhadap soal di komputer Anda.
//
//   SANDI_CONTOH_FORMULAS='…' npm run cek -- https://<user>.github.io/<repo>/
//
// Tanpa variabel sandi, pemeriksaan isi soal dilewati (yang lain tetap diperiksa).

import { loadEntries, loadQuestions } from "./moodle.ts";
import { decryptJSON, ITER, normalizePassword } from "../src/crypto.ts";
import { execFileSync } from "node:child_process";
import type { Question, Quiz, QuizMeta } from "../src/types.ts";

const base = (process.argv[2] ?? "").replace(/\/?$/, "/");
if (!/^https?:\/\//.test(base)) {
  console.error("Pemakaian: npm run cek -- https://<user>.github.io/<repo>/");
  process.exit(1);
}

let fails = 0, warns = 0;
const ok = (m: string) => console.log(`  ✓ ${m}`);
const bad = (m: string) => (fails++, console.log(`  ✗ ${m}`));
const warn = (m: string) => (warns++, console.log(`  ! ${m}`));
const sandiVar = (id: string) => `SANDI_${id.toUpperCase().replace(/-/g, "_")}`;
const fmt = (t: number) =>
  new Date(t).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "full", timeStyle: "short" }) + " WIB";

async function get(path: string) {
  const r = await fetch(base + path, { cache: "no-store" });
  return { r, text: await r.text() };
}
async function getJSON<T>(path: string): Promise<T | null> {
  const { r, text } = await get(path);
  if (!r.ok) return bad(`${path}: HTTP ${r.status}`), null;
  try {
    return JSON.parse(text);
  } catch {
    return bad(`${path}: bukan JSON (data belum di-commit? cek public/data)`), null;
  }
}

console.log(`Memeriksa ${base}\n`);

// 0. Repo: soal asli & daftar peserta tidak boleh ter-commit
console.log("Repo");
try {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  const bad0 = tracked.filter((f) => /^soal\/.*\.(xml|csv)$/i.test(f) || /^hasil-/.test(f) || /\.xml$/i.test(f) && !f.startsWith("contoh/"));
  if (bad0.length) bad(`file rahasia ter-commit: ${bad0.join(", ")} (hapus dari git DAN dari riwayat)`);
  else ok("tidak ada XML soal / CSV peserta / hasil yang ter-commit");
} catch {
  warn("git tidak tersedia; pemeriksaan repo dilewati");
}
for (const p of ["soal/kuis.json", "soal/contoh-formulas.xml", "contoh/contoh-formulas.xml"]) {
  const r = await fetch(base + p, { cache: "no-store" });
  if (r.ok && p.startsWith("soal/")) bad(`${p} dapat diunduh dari situs!`);
}


// 1. Halaman utama & jam server
console.log("Situs");
const home = await get("");
if (home.r.ok && home.text.includes('id="app"')) ok("halaman utama terbuka");
else bad(`halaman utama: HTTP ${home.r.status}`);
const serverDate = Date.parse(home.r.headers.get("date") ?? "");
if (!isNaN(serverDate)) {
  const skew = Math.round((Date.now() - serverDate) / 1000);
  ok(`jam server: ${fmt(serverDate)} (selisih dengan komputer ini ${skew} detik)`);
}
const now = isNaN(serverDate) ? Date.now() : serverDate;

// 2. Daftar ujian dibanding soal/kuis.json
console.log("\nDaftar ujian");
const index = await getJSON<QuizMeta[]>("data/index.json");
const local = loadEntries();
if (index) {
  for (const e of local) {
    const m = index.find((x) => x.id === e.id);
    if (!m) bad(`${e.id}: tidak ada di situs`);
  }
  for (const m of index) if (!local.some((e) => e.id === m.id)) warn(`${m.id}: ada di situs tetapi tidak di soal/kuis.json`);
}

// 3. Tiap ujian
for (const e of local) {
  console.log(`\n${e.title}  [${e.id}]`);
  const q = await getJSON<Quiz>(`data/${e.id}.json`);
  if (!q) continue;

  if (q.pratinjau) bad("data PRATINJAU terbit (jalankan npm run soal dengan sandi asli)");
  const same = (a?: string, b?: string) => (a ? Date.parse(a) : NaN) === (b ? Date.parse(b) : NaN) || (!a && !b);
  if (same(q.opensAt, e.opensAt) && same(q.closesAt, e.closesAt))
    ok(`jadwal: ${q.opensAt ? fmt(Date.parse(q.opensAt)) : "-"} s.d. ${q.closesAt ? fmt(Date.parse(q.closesAt)) : "-"}`);
  else bad(`jadwal di situs (${q.opensAt} – ${q.closesAt}) berbeda dengan kuis.json (${e.opensAt} – ${e.closesAt})`);

  if (q.opensAt && q.closesAt) {
    const o = Date.parse(q.opensAt), c = Date.parse(q.closesAt);
    if (now < o) ok(`status: belum dibuka (dibuka dalam ${Math.round((o - now) / 60000)} menit)`);
    else if (now < c) ok("status: SEDANG DIBUKA");
    else warn("status: sudah ditutup");
  }

  if (q.formUrl === e.formUrl) ok("tautan Google Form sesuai");
  else bad(`tautan Google Form berbeda: ${q.formUrl}`);
  if (q.formUrl) {
    const f = await fetch(q.formUrl, { redirect: "follow" }).catch(() => null);
    if (f?.ok) ok("Google Form dapat dibuka");
    else if (f?.status === 401) ok("Google Form aktif (meminta login Google, wajar untuk form dengan unggah file)");
    else warn(`Google Form tidak dapat dibuka otomatis (HTTP ${f?.status ?? "-"}); buka manual di browser`);
  }

  if (e.sandi) {
    if (q.questions) bad("soal TIDAK terenkripsi padahal \"sandi\": true");
    else if (q.encrypted) {
      ok("soal terenkripsi");
      if ((q.encrypted.iter ?? 250_000) < ITER) warn(`iterasi PBKDF2 ${q.encrypted.iter ?? 250_000} < ${ITER}: jalankan ulang npm run soal`);
    }
  } else if (e.mode === "ujian") warn("ujian tanpa sandi: soal bisa dibaca siapa saja sebelum jadwal");

  let questions: Question[] | undefined = q.questions;
  if (q.encrypted) {
    const env = process.env[sandiVar(e.id)];
    const pw = env && normalizePassword(env);
    if (!pw) {
      warn(`isi soal tidak diperiksa (variabel ${sandiVar(e.id)} tidak diisi)`);
      continue;
    }
    questions = await decryptJSON<Question[]>(q.encrypted, pw).catch(() => undefined);
    if (!questions) {
      bad(`sandi di ${sandiVar(e.id)} TIDAK cocok dengan soal yang terbit`);
      continue;
    }
    ok("sandi cocok");
  }
  if (!questions) continue;

  const expected = loadQuestions(e, e.mode === "latihan");
  if (JSON.stringify(questions) === JSON.stringify(expected)) ok(`isi ${questions.length} soal sama persis dengan soal/*.xml`);
  else bad(`isi soal berbeda dengan soal/*.xml (terbit ${questions.length}, lokal ${expected.length}): jalankan npm run soal lalu commit`);

  if (q.versi && expected.length && JSON.stringify(questions) === JSON.stringify(expected)) ok(`versi soal ${q.versi}`);
  const keyFields = (x: any) => x.key || x.keyFractions || x.parts?.some((p: any) => "answer" in p || "vars2" in p || "correctness" in p);
  if (e.mode === "ujian" && questions.some(keyFields)) bad("kunci jawaban ikut terbit!");
  else if (e.mode === "ujian") ok("kunci jawaban tidak ikut terbit");

  const html = JSON.stringify(questions);
  const imgs = (html.match(/<img /g) ?? []).length;
  if (html.includes("@@PLUGINFILE@@")) bad("ada gambar yang tidak ikut terbit (@@PLUGINFILE@@)");
  else if (imgs) ok(`${imgs} gambar ikut terbit`);
}

console.log(
  `\n${fails ? `✗ ${fails} masalah` : "✓ Semua pemeriksaan lolos"}${warns ? `, ${warns} peringatan` : ""}.`,
);
process.exit(fails ? 1 : 0);
