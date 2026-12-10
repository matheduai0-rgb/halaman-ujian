import type { Answer, FormulasAnswer, Question } from "./types.ts";
import { gradeFormulas } from "./formulas/question.ts";
export type { Answer };

// Terima "2", "-0,5", "3/4", "1.5e2"
export function parseNumber(s: string): number | null {
  const t = s.trim().replace(",", ".");
  const frac = t.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  if (t === "" || isNaN(Number(t))) return null;
  return Number(t);
}

// Pola jawaban singkat Moodle: "*" = wildcard
function wildcard(pattern: string, caseSensitive: boolean): RegExp {
  const esc = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${esc}$`, caseSensitive ? "" : "i");
}

/** Konteks yang dibutuhkan soal Formulas (varian bergantung pada kuis dan nomor peserta). */
export interface GradeCtx {
  quizId: string;
  nomor: string;
}

/** Nilai 0..1, atau null jika tidak bisa dinilai otomatis (esai / tanpa kunci). */
export function grade(q: Question, a: Answer | undefined, ctx?: GradeCtx): number | null {
  switch (q.type) {
    case "multichoice": {
      if (!q.keyFractions) return null;
      if (a === undefined) return 0;
      const picked = Array.isArray(a) ? (a as number[]) : [a as number];
      const sum = picked.reduce((s, i) => s + (q.keyFractions![i] ?? 0), 0);
      return Math.max(0, Math.min(1, sum));
    }
    case "numerical": {
      if (!q.key) return null;
      const x = typeof a === "string" ? parseNumber(a) : null;
      if (x === null) return 0;
      const hit = q.key.filter((k) => Math.abs(x - k.value) <= k.tolerance + 1e-9);
      return Math.max(0, ...hit.map((k) => k.fraction));
    }
    case "shortanswer": {
      if (!q.key) return null;
      if (typeof a !== "string" || !a.trim()) return 0;
      const hit = q.key.find((k) => wildcard(k.text, !!q.caseSensitive).test(a.trim()));
      return hit ? hit.fraction : 0;
    }
    case "matching": {
      if (!q.key) return null;
      const arr = Array.isArray(a) ? a : [];
      return q.key.filter((k, i) => arr[i] === k).length / q.key.length;
    }
    case "formulas": {
      if (!q.key || !ctx) return null;
      const ans = a && typeof a === "object" && !Array.isArray(a) ? (a as FormulasAnswer) : undefined;
      return gradeFormulas(q, ctx.quizId, ctx.nomor, ans).fraction;
    }
    case "essay":
      return null;
  }
}
