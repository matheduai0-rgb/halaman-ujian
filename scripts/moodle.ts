// Membaca file XML Moodle (dipakai oleh convert.ts dan nilai.ts).

import { XMLParser } from "fast-xml-parser";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { EssayMode, Formulas, FormulasPart, Mode, Question } from "../src/types.ts";
import { parseExpr, parseProgram, pruneProgram, varsOf } from "../src/formulas/lang.ts";
import { choiceBoxes } from "../src/formulas/question.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const srcDir = join(root, "soal");
// Data pratinjau ditulis ke folder terpisah (di-ignore git) agar tidak pernah ter-commit.
export const outDir = process.env.PRATINJAU ? join(root, "pratinjau", "data") : join(root, "public", "data");

// "file": satu XML, atau "files": beberapa XML yang digabung jadi satu kuis
export interface Entry {
  id: string;
  title: string;
  file?: string;
  files?: string[];
  mode: Mode;
  opensAt?: string; // ISO 8601, mis. "2026-12-14T08:00:00+07:00"
  closesAt?: string;
  formUrl?: string; // tautan Google Form untuk unggah
  essayMode?: EssayMode; // "kertas" (default) atau "ketik"
  sandi?: boolean; // true = soal dienkripsi; sandi dari variabel lingkungan
  petunjuk?: string[]; // baris petunjuk tambahan untuk peserta
}
export const loadEntries = (): Entry[] => JSON.parse(readFileSync(join(srcDir, "kuis.json"), "utf8"));
export const filesOf = (e: Entry) => e.files ?? (e.file ? [e.file] : []);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (name) => ["question", "answer", "answers", "subquestion", "file"].includes(name),
  parseTagValue: false,
  trimValues: true,
});

// Ambil isi <text> dari node seperti <questiontext><text>…</text></questiontext>
function txt(node: any): string {
  if (node == null) return "";
  if (Array.isArray(node)) return txt(node[0]);
  if (typeof node === "string" || typeof node === "number") return String(node);
  if ("text" in node) return txt(node.text);
  if ("#text" in node) return String(node["#text"]);
  return "";
}

// Teks HTML + gambar tersemat. Moodle menyimpan gambar sebagai
// <file name="x.png" encoding="base64">…</file> dan merujuknya dengan @@PLUGINFILE@@/x.png.
// Di sini rujukan itu diganti data URI, jadi gambar ikut di dalam JSON (dan ikut terenkripsi).
const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp",
};
function html(node: any): string {
  let out = txt(node);
  for (const f of (node && !Array.isArray(node) && node.file) || []) {
    const name: string = f["@_name"] ?? "";
    const data = String(f["#text"] ?? "").replace(/\s+/g, "");
    if (!name || !data) continue;
    const mime = MIME[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
    const uri = `data:${mime};base64,${data}`;
    for (const ref of new Set([name, encodeURIComponent(name), encodeURI(name)]))
      out = out.split(`@@PLUGINFILE@@/${ref}`).join(uri);
  }
  // Skrip Moodle (mis. pengubah desimal) tidak dijalankan halaman ini; dibuang agar data bersih.
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  if (out.includes("@@PLUGINFILE@@")) console.warn(`  ! ada file @@PLUGINFILE@@ yang tidak ditemukan di XML`);
  return out;
}

const num = (v: any, d = 0) => (v === undefined || v === "" ? d : Number(v));

// Acak deterministik (supaya build ulang tidak mengubah urutan)
function seededShuffle<T>(arr: T[], seed: string): T[] {
  let h = 1779033703 ^ seed.length;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 3432918353), (h = (h << 13) | (h >>> 19));
  const rand = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function convertQuestion(q: any, idx: number, category: string, withKey: boolean): Question | null {
  const type: string = q["@_type"];
  const base = {
    id: `q${idx + 1}`,
    name: txt(q.name),
    category,
    html: html(q.questiontext),
    grade: num(txt(q.defaultgrade), 1),
    ...(withKey && txt(q.generalfeedback) ? { feedback: html(q.generalfeedback) } : {}),
  };
  const answers: any[] = q.answer ?? [];

  switch (type) {
    case "multichoice":
    case "truefalse": {
      const options = answers.map((a) =>
        type === "truefalse" ? (txt(a) === "true" ? "Benar" : "Salah") : html(a),
      );
      return {
        ...base,
        type: "multichoice",
        single: type === "truefalse" || txt(q.single) !== "false",
        shuffle: type !== "truefalse" && txt(q.shuffleanswers) !== "false" && txt(q.shuffleanswers) !== "0",
        options,
        ...(withKey ? { keyFractions: answers.map((a) => num(a["@_fraction"]) / 100) } : {}),
      };
    }
    case "numerical":
      return {
        ...base,
        type: "numerical",
        ...(withKey
          ? {
              key: answers.map((a) => ({
                value: Number(txt(a)),
                tolerance: num(txt(a.tolerance)),
                fraction: num(a["@_fraction"]) / 100,
              })),
            }
          : {}),
      };
    case "shortanswer":
      return {
        ...base,
        type: "shortanswer",
        ...(withKey
          ? {
              caseSensitive: txt(q.usecase) === "1",
              key: answers.map((a) => ({ text: txt(a), fraction: num(a["@_fraction"]) / 100 })),
            }
          : {}),
      };
    case "matching": {
      const subs: any[] = q.subquestion ?? [];
      const pairs = subs.map((s) => ({ item: html(s), answer: decode(txt(s.answer)) }));
      // sub-soal tanpa teks (mis. "<p></p>") = pengecoh, hanya muncul sebagai pilihan
      const real = pairs.filter((p) => p.item.replace(/<[^>]*>|&nbsp;/g, "").trim() !== "");
      const choices = seededShuffle([...new Set(pairs.map((p) => p.answer))], base.name);
      return {
        ...base,
        type: "matching",
        items: real.map((p) => p.item),
        choices,
        ...(withKey ? { key: real.map((p) => choices.indexOf(p.answer)) } : {}),
      };
    }
    case "essay":
      return { ...base, type: "essay", lines: num(txt(q.responsefieldlines), 10) };
    case "formulas":
      return convertFormulas(q, base, withKey);
    default:
      console.warn(`  ! tipe soal "${type}" (${base.name}) belum didukung, dilewati`);
      return null;
  }
}

export function loadQuestions(entry: Entry, withKey: boolean): Question[] {
  return loadQuestionsFrom(filesOf(entry).map((f) => join(srcDir, f)), withKey);
}

/** Baca soal dari daftar path XML (absolut). */
export function loadQuestionsFrom(paths: string[], withKey: boolean): Question[] {
  const raw: any[] = paths.flatMap((f) => parser.parse(readFileSync(f, "utf8")).quiz?.question ?? []);
  let category = "";
  const questions: Question[] = [];
  for (const q of raw) {
    if (q["@_type"] === "category") {
      category = txt(q.category).replace(/^\$course\$\/top\//, "").split("/").pop() ?? "";
      continue;
    }
    if (txt(q.hidden) === "1") continue;
    const c = convertQuestion(q, questions.length, category, withKey);
    if (c) questions.push(c);
  }
  return questions;
}


// ---------------------------------------------------------------- Formulas (qtype_formulas)

/** Nama variabel yang dirujuk teks: {a}, {a[0]}, {=ekspresi}, dan daftar kotak pilihan {_0:daftar}. */
function textVars(html: string): Set<string> {
  const out = new Set<string>();
  for (const c of choiceBoxes(html).values()) out.add(c.varName);
  for (const m of html.matchAll(/\{=([^{}]+)\}|\{([A-Za-z]\w*)(?:\[\d+\])*\}/g)) {
    if (m[2]) out.add(m[2]);
    else
      try {
        varsOf(parseExpr(decode(m[1]))).reads.forEach((r) => out.add(r));
      } catch {
        /* ekspresi tidak valid: akan tampak sebagai galat di halaman */
      }
  }
  return out;
}

/** Variabel yang diisi himpunan {…} (domain variabel aljabar): selalu boleh dikirim. */
function setVars(src: string): Set<string> {
  const out = new Set<string>();
  for (const st of parseProgram(src))
    if (st.k === "assign" && st.target.k === "var" && st.v.k === "set") out.add(st.target.name);
  return out;
}

const minus = (a: Set<string>, b: Set<string>) => new Set([...a].filter((x) => !b.has(x)));
const written = (src: string) => {
  const w = new Set<string>();
  for (const st of parseProgram(src)) varsOf(st).writes.forEach((x) => w.add(x));
  return w;
};

function convertFormulas(q: any, base: any, withKey: boolean): Formulas {
  const name = base.name;
  const varsRandom = txt(q.varsrandom);
  const varsGlobal = txt(q.varsglobal);
  const raw: any[] = [...(q.answers ?? [])].sort((a, b) => num(txt(a.partindex)) - num(txt(b.partindex)));
  // cek sintaks sejak awal agar galat ketahuan saat npm run soal, bukan saat ujian
  for (const [label, src] of [["varsrandom", varsRandom], ["varsglobal", varsGlobal]] as const) {
    try {
      parseProgram(src);
    } catch (e) {
      throw new Error(`soal "${name}": ${label}: ${(e as Error).message}`);
    }
  }
  const full = raw.map((a, i) => {
    const part = {
      vars1: txt(a.vars1),
      answer: txt(a.answer),
      vars2: txt(a.vars2),
      correctness: txt(a.correctness),
      unitPenalty: num(txt(a.unitpenalty), 1),
      ruleId: num(txt(a.ruleid), 1),
      feedback: html(a.feedback) || undefined,
    };
    for (const [label, src, prog] of [["vars1", part.vars1, true], ["vars2", part.vars2, true], ["answer", part.answer, false], ["correctness", part.correctness, false]] as const) {
      if (!src.trim()) continue;
      try {
        prog ? parseProgram(src) : parseExpr(src);
      } catch (e) {
        throw new Error(`soal "${name}" part ${i + 1}: ${label}: ${(e as Error).message}`);
      }
    }
    if (!part.answer.trim()) throw new Error(`soal "${name}" part ${i + 1}: jawaban (answer) kosong`);
    if (txt(a.otherrule).trim()) console.warn(`  ! "${name}" part ${i + 1}: aturan satuan tambahan (otherrule) belum didukung, diabaikan`);
    return part;
  });

  const parts: FormulasPart[] = raw.map((a, i) => {
    const text = html(a.subqtext);
    const at = num(txt(a.answertype), 0);
    if (![0, 10, 100, 1000].includes(at)) throw new Error(`soal "${name}" part ${i + 1}: answertype ${at} tidak dikenal`);
    const choices = choiceBoxes(text);
    for (const m of text.matchAll(/\{_(\d+):[^}]*\}/g))
      if (!choices.has(Number(m[1]))) throw new Error(`soal "${name}" part ${i + 1}: kotak pilihan ${m[0]} tidak dikenali (bentuk: {_0:daftar}, {_0:daftar:MC}, :MCE, :MCS, :MCES)`);
    for (const b of choices.keys())
      if (b >= Math.max(1, num(txt(a.numbox), 1))) throw new Error(`soal "${name}" part ${i + 1}: kotak {_${b}} melebihi numbox`);
    const vars1 = full[i].vars1;
    // Pangkas vars1: hanya yang perlu untuk teks part (+ domain variabel aljabar).
    const need = new Set([...textVars(text), ...setVars(vars1)]);
    const pr = withKey ? { src: vars1, needed: need } : pruneProgram(vars1, need);
    return {
      placeholder: txt(a.placeholder).replace(/^\{|\}$/g, ""),
      html: text,
      answerType: at as FormulasPart["answerType"],
      numBox: Math.max(1, num(txt(a.numbox), 1)),
      vars1: pr.src,
      unit: txt(a.postunit),
      mark: num(txt(a.answermark), 1),
      _needFromGlobal: minus(pr.needed, written(pr.src)),
    } as FormulasPart & { _needFromGlobal: Set<string> };
  });

  // Pangkas varsGlobal: hanya yang dirujuk teks utama / teks part / vars1 yang dikirim.
  const needG = new Set([...textVars(base.html), ...setVars(varsGlobal)]);
  for (const p of parts as any[]) {
    p._needFromGlobal.forEach((x: string) => needG.add(x));
    delete p._needFromGlobal;
  }
  const globalOut = withKey ? varsGlobal : pruneProgram(varsGlobal, needG).src;

  const out: Formulas = {
    ...base,
    grade: base.grade || parts.reduce((s2, p) => s2 + p.mark, 0),
    type: "formulas",
    varsRandom,
    varsGlobal: globalOut,
    parts,
    ...(withKey ? { key: { varsGlobal, parts: full } } : {}),
  };
  return out;
}
