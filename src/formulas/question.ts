// Soal Formulas: varian per peserta, tampilan teks, validasi jawaban, dan penilaian.
// Modul ini dipakai browser (tampilan/validasi; penilaian hanya di mode latihan)
// dan scripts/nilai.ts (penilaian resmi) — kode yang sama, hasil yang sama.

import type { Formulas, FormulasAnswer } from "../types.ts";
import {
  FUNCS, FormulasError, ev, evalExpr, fmtValue, isList, isSet, makeRng, newScope, parseExpr, run,
  type Node, type Value,
} from "./lang.ts";
import { seededOrder } from "../shuffle.ts";

/** Nomor peserta dinormalkan: huruf besar, tanpa spasi. */
export const normNomor = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");

export const seedOf = (quizId: string, qid: string, nomor: string) => `${quizId}|${qid}|${normNomor(nomor)}`;

export interface Variant {
  /** Nilai variabel acak (dasar sidik varian). */
  random: Map<string, Value>;
  /** Variabel setelah varsGlobal. */
  global: Map<string, Value>;
  /** Variabel tiap part setelah vars1. */
  parts: Map<string, Value>[];
}

/**
 * Bangkitkan varian soal untuk seorang peserta.
 * full = true memakai program lengkap dari kunci (penilai / mode latihan).
 */
export function makeVariant(q: Formulas, quizId: string, nomor: string, full = false): Variant {
  const seed = seedOf(quizId, q.id, nomor);
  const s = newScope(makeRng(seed), "random");
  run(q.varsRandom, s);
  const random = new Map(s.vars);
  // Tahap global & lokal memakai RNG sendiri, agar pemangkasan program tidak menggeser urutan acak.
  const g = newScope(makeRng(seed + "|global"), "global", s.vars);
  run(full && q.key ? q.key.varsGlobal : q.varsGlobal, g);
  const parts = q.parts.map((p, i) => {
    const l = newScope(makeRng(`${seed}|part${i}`), "global", g.vars);
    run(full && q.key ? q.key.parts[i].vars1 : p.vars1, l);
    return l.vars;
  });
  return { random, global: g.vars, parts };
}

// ---------------------------------------------------------------- teks

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Ganti {a}, {a[1]}, {=ekspresi} dengan nilai. Nama yang tidak dikenal dibiarkan (mis. {x} di LaTeX). */
export function substitute(html: string, vars: Map<string, Value>): string {
  return html.replace(/\{=([^{}]+)\}|\{([A-Za-z]\w*)((?:\[\d+\])*)\}/g, (m, expr, name, idx) => {
    try {
      if (expr !== undefined) return escapeHtml(fmtValue(evalExpr(decodeEntities(expr), newScope(() => 0, "global", vars))));
      if (!vars.has(name)) return m;
      let v = vars.get(name)!;
      for (const i of (idx as string).match(/\d+/g) ?? []) {
        if (!isList(v)) return m;
        v = v[Number(i)];
      }
      return v === undefined ? m : escapeHtml(fmtValue(v));
    } catch (e) {
      return `<span class="ferror">[${escapeHtml(m)}: ${escapeHtml((e as Error).message)}]</span>`;
    }
  });
}

export interface RenderedPart {
  html: string; // teks part (sudah disubstitusi); berisi {_0}…{_u} untuk diganti kotak isian
  index: number;
}

/** Teks utama + part sesuai urutan placeholder {#n}. Part tanpa placeholder ditaruh di akhir. */
export function layout(q: Formulas, v: Variant): { main: string; slots: Map<string, number>; tail: number[] } {
  const main = substitute(q.html, v.global);
  const slots = new Map<string, number>();
  const tail: number[] = [];
  q.parts.forEach((p, i) => {
    if (p.placeholder && main.includes(`{${p.placeholder}}`)) slots.set(p.placeholder, i);
    else tail.push(i);
  });
  return { main, slots, tail };
}

export const partHtml = (q: Formulas, v: Variant, i: number) => substitute(q.parts[i].html, v.parts[i]);

// ---------------------------------------------------------------- kotak pilihan

/**
 * Kotak pilihan qtype_formulas: {_n:daftar} atau {_n:daftar:MC|MCE}, akhiran S = diacak.
 *   {_0:pil}        dropdown          {_0:pil:MC}   tombol radio
 *   {_0:pil:MCE}    dropdown          {_0:pil:MCS}  radio, urutan diacak (MCES: dropdown diacak)
 * Jawaban peserta = indeks opsi pada daftar ASLI (0, 1, …), sama seperti di Moodle,
 * sehingga kolom answer berisi indeks opsi yang benar.
 */
export interface ChoiceBox {
  varName: string;
  dropdown: boolean;
  shuffle: boolean;
}

export const CHOICE_RE = /\{_(\d+):([A-Za-z]\w*)(?::(MC)(E?)(S?))?\}/g;

/** Kotak pilihan dalam teks part, per nomor kotak. */
export function choiceBoxes(html: string): Map<number, ChoiceBox> {
  const out = new Map<number, ChoiceBox>();
  for (const m of html.matchAll(CHOICE_RE))
    out.set(Number(m[1]), { varName: m[2], dropdown: !m[3] || m[4] === "E", shuffle: m[5] === "S" });
  return out;
}

/** Teks opsi (HTML) kotak pilihan pada varian ini. */
export function choiceOptions(v: Variant, i: number, c: ChoiceBox): string[] {
  const val = v.parts[i].get(c.varName);
  if (val === undefined) throw new FormulasError(`daftar pilihan "${c.varName}" tidak ditemukan`);
  if (!isList(val) || !val.length) throw new FormulasError(`"${c.varName}" harus berupa daftar (list) yang tidak kosong`);
  return val.map((x) => (typeof x === "string" ? x : fmtValue(x)));
}

/** Urutan tampil opsi (indeks asli). Pengacakan (S) berbeda per peserta, tetap sama saat dinilai. */
export function choiceOrder(quizId: string, qid: string, nomor: string, i: number, box: number, n: number, shuffle: boolean): number[] {
  return shuffle ? seededOrder(n, `${seedOf(quizId, qid, nomor)}|mc${i}_${box}`) : [...Array(n).keys()];
}

// ---------------------------------------------------------------- jawaban peserta

export const ANSWER_TYPES: Record<number, string> = {
  0: "bilangan",
  10: "ekspresi numerik",
  100: "formula numerik",
  1000: "formula aljabar",
};

const MATH_FUNCS = new Set([
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "sec", "csc", "cot",
  "sqrt", "exp", "ln", "log", "log10", "lg", "lb", "abs", "floor", "ceil", "fact", "ncr", "npr", "atan2", "pow",
]);

/** Variabel aljabar (nilai {…} yang belum dipilih) yang ada di scope part. */
export function algebraicVars(vars: Map<string, Value>): string[] {
  return [...vars].filter(([, v]) => isSet(v)).map(([k]) => k);
}

/** Desimal koma → titik untuk bilangan/ekspresi numerik ("0,5" → "0.5"). */
const fixComma = (s: string) => s.replace(/(\d),(\d)/g, "$1.$2");

/**
 * Parse jawaban peserta sesuai tipe. Melempar FormulasError dengan pesan yang ramah
 * bila formatnya tidak sesuai. Mengembalikan null bila kosong.
 */
export function parseResponse(text: string, answerType: number, algVars: string[] = []): Node | null {
  let t = text.trim();
  if (!t) return null;
  if (answerType === 0 || answerType === 10) t = fixComma(t);
  if (answerType === 0) {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) throw new FormulasError("isikan satu bilangan, mis. 2.5 atau -3e4");
    return { k: "num", v: Number(t) };
  }
  const node = parseExpr(t, { implicitMul: true });
  const allowVars = new Set(answerType === 1000 ? algVars : []);
  const check = (n: Node): void => {
    switch (n.k) {
      case "num":
        return;
      case "var":
        if (n.name === "pi" || allowVars.has(n.name)) return;
        throw new FormulasError(answerType === 1000 ? `variabel "${n.name}" tidak dikenal (yang boleh: ${algVars.join(", ") || "-"})` : `variabel "${n.name}" tidak boleh dipakai di sini`);
      case "un":
        if (n.op === "!") throw new FormulasError("operator ! tidak boleh");
        return check(n.a);
      case "bin":
        if (!["+", "-", "*", "/", "**"].includes(n.op)) throw new FormulasError(`operator ${n.op} tidak boleh`);
        check(n.a), check(n.b);
        return;
      case "call":
        if (n.f === "pi" && !n.args.length) return;
        if (answerType < 100) throw new FormulasError("fungsi tidak boleh dipakai pada tipe ini; hanya angka dan + − × ÷ ^");
        if (!MATH_FUNCS.has(n.f)) throw new FormulasError(`fungsi "${n.f}" tidak boleh`);
        n.args.forEach(check);
        return;
      default:
        throw new FormulasError("bentuk jawaban tidak valid");
    }
  };
  check(node);
  return node;
}

/** Untuk umpan balik langsung di browser: null bila valid/kosong, atau pesan kesalahan. */
export function validate(text: string, answerType: number, algVars: string[]): string | null {
  try {
    const n = parseResponse(text, answerType, algVars);
    if (n && answerType !== 1000) {
      const v = ev(n, newScope(() => 0));
      if (typeof v !== "number" || !Number.isFinite(v)) return "nilai tidak terdefinisi";
    }
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ---------------------------------------------------------------- satuan

const SI: Record<string, number> = {
  T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 1e1, d: 1e-1, c: 1e-2, m: 1e-3, u: 1e-6, "µ": 1e-6, "μ": 1e-6, n: 1e-9, p: 1e-12,
};
const normUnit = (s: string) => s.replace(/\*\*/g, "^").replace(/·|\*/g, " ").replace(/\s+/g, " ").trim();

/**
 * Faktor pengali nilai peserta berdasarkan satuan yang ditulis, atau null bila satuannya salah.
 * Satuan alternatif dipisah "=" di postunit, mis. "m/s = m s^-1".
 * ruleId 1: awalan SI pada satuan pertama diperbolehkan (km → 1000 m, cm^2 → 1e-4 m^2).
 */
export function unitFactor(given: string, postunit: string, ruleId: number): number | null {
  const g = normUnit(given);
  const accepted = postunit.split("=").map(normUnit).filter(Boolean);
  if (accepted.includes(g)) return 1;
  if (ruleId !== 1) return null;
  for (const a of accepted) {
    const m = /^([A-Za-zµμΩ°]+)(\^(-?\d+))?(.*)$/.exec(a);
    if (!m) continue;
    const [, base, , pow = "1", rest] = m;
    for (const [pre, f] of Object.entries(SI))
      if (g === `${pre}${base}${m[2] ?? ""}${rest}`) return Math.pow(f, Number(pow));
  }
  return null;
}

// ---------------------------------------------------------------- penilaian

export interface PartResult {
  fraction: number; // 0..1
  mark: number; // poin diperoleh
  max: number;
  model: string; // jawaban acuan (untuk laporan penilai)
  note: string; // alasan singkat
}

const SAMPLE_POINTS = 12;

function asList(v: Value, n: number): Value[] {
  const l = isList(v) ? v : [v];
  if (l.length !== n) throw new FormulasError(`jawaban acuan berisi ${l.length} nilai, padahal ada ${n} kotak isian`);
  return l;
}

/** Nilai satu part. q harus memuat kunci (q.key). */
export function gradePart(q: Formulas, v: Variant, i: number, ans: FormulasAnswer | undefined, seed = ""): PartResult {
  const p = q.parts[i], k = q.key?.parts[i];
  if (!k) throw new Error(`soal ${q.id}: kunci tidak ada`);
  const scope = newScope(makeRng(`${seed}|grade${i}`), "global", v.parts[i]);
  const model = asList(evalExpr(k.answer, scope), p.numBox);
  const choices = choiceBoxes(p.html);
  const optionsOf = (b: number) => (choices.has(b) ? choiceOptions(v, i, choices.get(b)!) : null);
  const modelText = model
    .map((m, b) => {
      const opts = optionsOf(b);
      // kotak pilihan: tampilkan juga teks opsinya, mis. "3 [\(-13\)]"
      return opts && typeof m === "number" && opts[m] !== undefined ? `${fmtValue(m)} [${opts[m].replace(/<[^>]*>/g, "")}]` : fmtValue(m);
    })
    .join("; ");
  const res = { fraction: 0, mark: 0, max: p.mark, model: modelText, note: "" };
  const raw = Array.from({ length: p.numBox }, (_, b) => ans?.[`${i}_${b}`] ?? "");
  if (raw.every((r) => !r.trim())) return { ...res, note: "kosong" };
  for (const [b] of choices) {
    const r = raw[b]?.trim();
    if (r && !(/^\d+$/.test(r) && Number(r) < optionsOf(b)!.length)) return { ...res, note: `pilihan tidak valid pada kotak ${b + 1}` };
  }

  // satuan
  let factor = 1, unitOk = true;
  if (p.unit) {
    const f = unitFactor(ans?.[`${i}_u`] ?? "", p.unit, k.ruleId);
    if (f === null) unitOk = false;
    else factor = f;
  }

  const algVars = algebraicVars(v.parts[i]);
  let nodes: (Node | null)[];
  try {
    nodes = raw.map((r) => parseResponse(r, p.answerType, algVars));
  } catch (e) {
    return { ...res, note: `format tidak valid: ${(e as Error).message}` };
  }
  if (nodes.some((n) => n === null)) return { ...res, note: "ada kotak yang kosong" };

  try {
    if (p.answerType === 1000) {
      // Formula aljabar: bandingkan di beberapa titik acak dari himpunan variabel aljabar.
      const rng = makeRng(`${seed}|alg${i}`);
      const diffs: number[] = [], mods: number[] = [];
      for (let t = 0; t < SAMPLE_POINTS; t++) {
        const pt = new Map(v.parts[i]);
        for (const name of algVars) {
          const set = (v.parts[i].get(name) as { set: Value[] }).set;
          pt.set(name, set[Math.floor(rng() * set.length)]);
        }
        const ps = newScope(rng, "global", pt);
        model.forEach((m, b) => {
          const mv = Number(ev(parseExpr(String(m), { implicitMul: true }), ps));
          const rv = Number(ev(nodes[b]!, ps)) * factor;
          diffs.push(Math.abs(mv - rv));
          mods.push(mv);
        });
      }
      const err = Math.sqrt(diffs.reduce((s, d) => s + d * d, 0) / diffs.length);
      const norm = Math.sqrt(mods.reduce((s, d) => s + d * d, 0) / mods.length);
      scope.vars.set("_diff", diffs);
      scope.vars.set("_err", err);
      scope.vars.set("_relerr", norm === 0 ? (err === 0 ? 0 : Infinity) : err / norm);
      scope.vars.set("_r", raw);
    } else {
      const r = nodes.map((n) => Number(ev(n!, newScope(() => 0))) * factor);
      if (r.some((x) => !Number.isFinite(x))) return { ...res, note: "nilai tidak terdefinisi" };
      const a = model.map((m) => {
        if (typeof m !== "number") throw new FormulasError("jawaban acuan bukan bilangan");
        return m;
      });
      const err = Math.sqrt(a.reduce((s, x, j) => s + (x - r[j]) ** 2, 0));
      const norm = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
      scope.vars.set("_err", err);
      scope.vars.set("_relerr", norm === 0 ? (err === 0 ? 0 : Infinity) : err / norm);
      scope.vars.set("_a", a);
      scope.vars.set("_r", r);
      r.forEach((x, j) => scope.vars.set(`_${j}`, x));
    }
    if (k.vars2.trim()) run(k.vars2, scope);
    const c = evalExpr(k.correctness.trim() || "_relerr < 0.01", scope);
    let frac = typeof c === "number" ? Math.max(0, Math.min(1, c)) : 0;
    let note = frac >= 1 ? "benar" : frac > 0 ? "sebagian" : "salah";
    if (!unitOk) {
      frac *= 1 - k.unitPenalty;
      note += ", satuan salah";
    }
    return { ...res, fraction: frac, mark: frac * p.mark, note };
  } catch (e) {
    return { ...res, note: `galat penilaian: ${(e as Error).message}` };
  }
}

/** Nilai semua part. */
export function gradeFormulas(q: Formulas, quizId: string, nomor: string, ans: FormulasAnswer | undefined) {
  const v = makeVariant(q, quizId, nomor, true);
  const seed = seedOf(quizId, q.id, nomor);
  const parts = q.parts.map((_, i) => gradePart(q, v, i, ans, seed));
  const max = parts.reduce((s, p) => s + p.max, 0);
  const got = parts.reduce((s, p) => s + p.mark, 0);
  return { parts, fraction: max ? got / max : 0, variant: v };
}

// ---------------------------------------------------------------- sidik varian

/** Teks kanonik nilai variabel acak semua soal Formulas (urut id soal) untuk di-hash. */
export function variantCanon(qs: Formulas[], quizId: string, nomor: string): string {
  return qs
    .map((q) => {
      const r = makeVariant(q, quizId, nomor).random;
      return `${q.id}:` + [...r].map(([k, x]) => `${k}=${fmtValue(x)}`).join(";");
    })
    .join("|");
}

export { FUNCS };
