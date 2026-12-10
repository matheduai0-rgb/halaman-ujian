// Menilai kode jawaban peserta.
//
//   npm run nilai -- <id-kuis> [--sheet respons.csv] [--json folder/] [opsi]
//
// Sumber jawaban (boleh keduanya):
//   --sheet <file.csv>   ekspor Google Sheet respons Form (File → Download → CSV).
//                        Kolom kode dideteksi otomatis (sel berisi "HSU1:"), atau --kolom "<judul kolom>".
//                        Kolom stempel waktu: kolom pertama, atau --kolom-waktu "<judul>".
//   --json <folder>      file jawaban-*.json yang diunggah peserta (cadangan), dicari rekursif.
// Opsi lain:
//   --peserta <csv>      daftar peserta (kolom "nomor", opsional "nama"); default soal/peserta.csv bila ada.
//   --format-waktu dmy|mdy   urutan tanggal stempel waktu Sheet (default dmy, mis. 15/01/2027 08:45:12).
//   --zona +07:00        zona waktu stempel waktu Sheet (default +07:00, WIB).
//   --keluar <nama>      awalan file hasil (default hasil-<id-kuis>) → .csv dan .json
//
// Kunci jawaban dibaca dari soal/*.xml. Soal esai tidak dinilai di sini.
// Hasil CSV siap dibaca Python:  pandas.read_csv("hasil-<id>.csv")

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { loadEntries, loadQuestions, srcDir } from "./moodle.ts";
import { parseCSV } from "./csv.ts";
import { grade } from "../src/grade.ts";
import { gradeFormulas, normNomor } from "../src/formulas/question.ts";
import { decodeSubmission, hashVarian } from "../src/jawaban.ts";
import { LETTERS, optionOrder } from "../src/shuffle.ts";
import type { Answer, FormulasAnswer, Question, Submission } from "../src/types.ts";

// ---------------------------------------------------------------- argumen

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const sheetPath = opt("sheet");
const jsonDir = opt("json");
const kolom = opt("kolom");
const kolomWaktu = opt("kolom-waktu");
const fmtWaktu = opt("format-waktu") ?? "dmy";
const zona = opt("zona") ?? "+07:00";
let pesertaPath = opt("peserta");
const keluar = opt("keluar");
const id = argv[0];
const outBase = keluar ?? `hasil-${id}`;
if (!id || (!sheetPath && !jsonDir)) {
  console.error("Pemakaian: npm run nilai -- <id-kuis> [--sheet respons.csv] [--json folder/] [--peserta peserta.csv]");
  process.exit(1);
}
const entry = loadEntries().find((e) => e.id === id);
if (!entry) throw new Error(`Kuis "${id}" tidak ada di soal/kuis.json`);
const questions = loadQuestions(entry, true);
const auto = questions.filter((q) => q.type !== "essay");
const published = loadQuestions(entry, entry.mode === "latihan");
const versi = createHash("sha256").update(JSON.stringify(published)).digest("hex").slice(0, 12);
const closes = entry.closesAt ? Date.parse(entry.closesAt) : Infinity;

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** Stempel waktu Google Sheet ("15/01/2027 8:45:12") → epoch ms. */
function parseStamp(s: string): number {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return Date.parse(t);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ T,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?/.exec(t);
  if (!m) return NaN;
  const [d, mo] = fmtWaktu === "mdy" ? [m[2], m[1]] : [m[1], m[2]];
  const p = (x: string) => x.padStart(2, "0");
  return Date.parse(`${m[3]}-${p(mo)}-${p(d)}T${p(m[4])}:${m[5]}:${p(m[6] ?? "0")}${zona}`);
}

// ---------------------------------------------------------------- kumpulkan kiriman

interface Raw {
  sumber: string; // "sheet:baris 5" / "json:path"
  stamp: number; // waktu terima (stempel Form) atau waktu di dalam kode
  stampFrom: "form" | "kode";
  code?: string;
  sub?: Submission;
  error?: string;
}
const raws: Raw[] = [];

if (sheetPath) {
  const rows = parseCSV(readFileSync(sheetPath, "utf8"));
  const head = rows[0] ?? [];
  const ci = kolom ? head.indexOf(kolom) : head.findIndex((_, j) => rows.slice(1).some((r) => (r[j] ?? "").includes("HSU1:")));
  if (ci < 0) throw new Error(kolom ? `kolom "${kolom}" tidak ada di ${sheetPath}` : `tidak ada kolom berisi kode HSU1: di ${sheetPath}`);
  const ti = kolomWaktu ? head.indexOf(kolomWaktu) : 0;
  console.log(`Sheet: kolom kode "${head[ci]}", kolom waktu "${head[ti] ?? "-"}", ${rows.length - 1} baris`);
  rows.slice(1).forEach((r, k) => {
    const code = r[ci] ?? "";
    if (!code.trim()) return; // baris tanpa kode (mis. hanya unggah PDF esai / JSON)
    raws.push({ sumber: `sheet:baris ${k + 2}`, stamp: ti >= 0 ? parseStamp(r[ti] ?? "") : NaN, stampFrom: "form", code });
  });
}

if (jsonDir) {
  const files: string[] = [];
  (function walk(d: string) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.toLowerCase().endsWith(".json")) files.push(p);
    }
  })(jsonDir);
  for (const f of files.sort()) {
    const sumber = `json:${relative(jsonDir, f)}`;
    try {
      const j = JSON.parse(readFileSync(f, "utf8"));
      if (typeof j.kode !== "string") throw new Error("tidak berisi kode jawaban");
      raws.push({ sumber, stamp: NaN, stampFrom: "kode", code: j.kode });
    } catch (e) {
      raws.push({ sumber, stamp: NaN, stampFrom: "kode", error: (e as Error).message });
    }
  }
}

for (const r of raws) {
  if (r.error || !r.code) continue;
  try {
    r.sub = await decodeSubmission(r.code);
    if (isNaN(r.stamp)) (r.stamp = Date.parse(r.sub.waktu)), (r.stampFrom = "kode");
    if (r.sub.kuis !== id) r.error = `kode untuk kuis "${r.sub.kuis}", bukan "${id}"`;
  } catch (e) {
    r.error = (e as Error).message;
  }
}

// ---------------------------------------------------------------- daftar peserta

pesertaPath ??= existsSync(join(srcDir, "peserta.csv")) ? join(srcDir, "peserta.csv") : undefined;
let roster: Map<string, string> | null = null;
if (pesertaPath) {
  const rows = parseCSV(readFileSync(pesertaPath, "utf8"));
  const head = rows[0].map((x) => x.trim().toLowerCase());
  const ni = head.indexOf("nomor"), na = head.indexOf("nama");
  if (ni < 0) throw new Error(`${pesertaPath}: perlu kolom "nomor"`);
  roster = new Map(rows.slice(1).map((r) => [normNomor(r[ni] ?? ""), na >= 0 ? (r[na] ?? "") : ""]));
  console.log(`Daftar peserta: ${roster.size} nomor dari ${pesertaPath}`);
}

// ---------------------------------------------------------------- nilai

function answerText(q: Question, a: Answer | undefined): string {
  if (a === undefined) return "";
  switch (q.type) {
    case "multichoice": {
      const order = optionOrder(id, q.id, q.options.length, q.shuffle);
      const picked = Array.isArray(a) ? (a as number[]) : [a as number];
      return picked.map((o) => LETTERS[order.indexOf(o)] ?? "?").sort().join(",");
    }
    case "matching":
      return (Array.isArray(a) ? a : []).map((x) => (x === null ? "-" : String(Number(x) + 1))).join(",");
    case "formulas":
      return Object.entries(a as FormulasAnswer).sort().map(([k, v]) => `${k}=${v}`).join("; ");
    default:
      return String(a);
  }
}

// semua kiriman per nomor; yang dinilai: kiriman terakhir yang tepat waktu
const byNomor = new Map<string, Raw[]>();
for (const r of raws.filter((x) => x.sub && !x.error)) {
  const n = normNomor(r.sub!.nomor);
  byNomor.set(n, [...(byNomor.get(n) ?? []), r]);
}

interface Hasil {
  nomor: string;
  nama: string;
  waktu: string;
  sumber: string;
  total: number;
  maks: number;
  tanda: string[];
  soal: { id: string; nama: string; nilai: number; maks: number; jawaban: string; bagian?: unknown }[];
}
const hasil: Hasil[] = [];
const maks = auto.reduce((s, q) => s + q.grade, 0);

for (const [nomor, list] of [...byNomor].sort(([a], [b]) => a.localeCompare(b))) {
  list.sort((a, b) => (a.stamp || 0) - (b.stamp || 0));
  const onTime = list.filter((r) => !(r.stamp > closes));
  const pick = onTime.at(-1) ?? list.at(-1)!;
  const sub = pick.sub!;
  const tanda: string[] = [];
  if (list.length > 1) tanda.push(`ganda(${list.length})`);
  if (pick.stamp > closes) tanda.push("terlambat");
  if (pick.stampFrom === "kode") tanda.push("waktu-dari-kode");
  if (roster && !roster.has(nomor)) tanda.push("nomor-tak-dikenal");
  if (sub.versi && sub.versi !== versi) tanda.push("versi-soal-beda");
  if ((await hashVarian(questions, id, nomor)) !== sub.hashVarian) tanda.push("varian-tak-cocok");

  const soal = auto.map((q) => {
    const a = sub.ans[q.id];
    if (q.type === "formulas") {
      const r = gradeFormulas(q, id, nomor, a as FormulasAnswer | undefined);
      return {
        id: q.id, nama: q.name, nilai: r.fraction * q.grade, maks: q.grade, jawaban: answerText(q, a),
        bagian: r.parts.map((p) => ({ nilai: p.fraction, acuan: p.model, catatan: p.note })),
      };
    }
    return { id: q.id, nama: q.name, nilai: (grade(q, a) ?? 0) * q.grade, maks: q.grade, jawaban: answerText(q, a) };
  });
  hasil.push({
    nomor,
    nama: sub.nama,
    waktu: isNaN(pick.stamp) ? "" : new Date(pick.stamp).toISOString(),
    sumber: pick.sumber,
    total: soal.reduce((s, x) => s + x.nilai, 0),
    maks,
    tanda,
    soal,
  });
}
if (roster)
  for (const [n, nama] of roster)
    if (!byNomor.has(n)) hasil.push({ nomor: n, nama, waktu: "", sumber: "", total: 0, maks, tanda: ["tidak-mengirim"], soal: [] });

// ---------------------------------------------------------------- tulis

const head = ["nomor", "nama", "waktu", "sumber", "total", "maks", "tanda", ...auto.map((q) => `nilai_${q.id}`), ...auto.map((q) => `jawaban_${q.id}`)];
const lines = [
  head,
  ...hasil.map((h) => [
    h.nomor, h.nama, h.waktu, h.sumber, h.total.toFixed(2), h.maks, h.tanda.join(" "),
    ...auto.map((q) => h.soal.find((s) => s.id === q.id)?.nilai.toFixed(2) ?? ""),
    ...auto.map((q) => h.soal.find((s) => s.id === q.id)?.jawaban ?? ""),
  ]),
];
writeFileSync(`${outBase}.csv`, "﻿" + lines.map((r) => r.map(csvCell).join(",")).join("\n") + "\n");
const ditolak = raws.filter((r) => r.error).map((r) => ({ sumber: r.sumber, galat: r.error }));
writeFileSync(`${outBase}.json`, JSON.stringify({ kuis: id, versi, dinilai: new Date().toISOString(), hasil, ditolak }, null, 2));

console.log(`✓ ${byNomor.size} peserta dinilai (skor maksimum ${maks}) → ${outBase}.csv, ${outBase}.json`);
const count = (t: string) => hasil.filter((h) => h.tanda.some((x) => x.startsWith(t))).length;
for (const [t, msg] of [
  ["ganda", "mengirim lebih dari sekali (yang dinilai: kiriman terakhir yang tepat waktu)"],
  ["terlambat", "terlambat"],
  ["varian-tak-cocok", "VARIAN TIDAK COCOK: nomor di kode berbeda dengan nomor saat mengerjakan, atau soal diubah. Periksa!"],
  ["versi-soal-beda", "mengerjakan versi soal yang berbeda dengan soal/*.xml sekarang"],
  ["nomor-tak-dikenal", "nomor tidak ada di daftar peserta"],
  ["tidak-mengirim", "tidak mengirim"],
] as const)
  if (count(t)) console.log(`! ${count(t)} peserta ${msg}`);
if (ditolak.length) console.log(`! ${ditolak.length} kiriman ditolak:\n  ` + ditolak.map((e) => `${e.sumber}: ${e.galat}`).join("\n  "));
