// Pemeriksaan kebocoran kunci soal Formulas.
// Data yang terbit hanya memuat variabel yang perlu untuk menampilkan soal. Di sini dicek,
// untuk beberapa nomor peserta contoh, apakah ada variabel terbit yang nilainya SAMA dengan
// jawaban acuan; kalau ya, jawaban itu bisa dibaca peserta lewat alat pengembang browser.

import type { Formulas, Question } from "../src/types.ts";
import { makeVariant, seedOf } from "../src/formulas/question.ts";
import { evalExpr, isList, makeRng, newScope, type Value } from "../src/formulas/lang.ts";

const SAMPLE = ["CONTOH-1", "CONTOH-2", "CONTOH-3"];

const flatNums = (v: Value): number[] =>
  typeof v === "number" ? [v] : isList(v) ? v.flatMap(flatNums) : [];

export function leakWarnings(quizId: string, full: Formulas[], published: Question[]): string[] {
  const out: string[] = [];
  for (const fq of full) {
    const pq = published.find((x) => x.id === fq.id) as Formulas | undefined;
    if (!pq) continue;
    if ((pq as any).key) out.push(`"${fq.name}": kunci ikut terbit!`);
    const hits = new Set<string>();
    for (const nomor of SAMPLE) {
      let vFull, vPub;
      try {
        vFull = makeVariant(fq, quizId, nomor, true);
        vPub = makeVariant(pq, quizId, nomor, false);
      } catch (e) {
        out.push(`"${fq.name}": galat saat membangkitkan varian (${(e as Error).message})`);
        break;
      }
      fq.parts.forEach((p, i) => {
        if (p.answerType === 1000) return; // aljabar: jawaban berupa rumus, tidak diperiksa di sini
        let model: number[];
        try {
          const s = newScope(makeRng(seedOf(quizId, fq.id, nomor)), "global", vFull.parts[i]);
          model = flatNums(evalExpr(fq.key!.parts[i].answer, s));
        } catch (e) {
          out.push(`"${fq.name}" part ${i + 1}: jawaban acuan galat: ${(e as Error).message}`);
          return;
        }
        for (const [name, val] of vPub.parts[i]) {
          const nums = flatNums(val);
          for (const m of model)
            // bilangan bulat kecil (0..10) wajar muncul di mana-mana; jangan diperingatkan
            if (!(Number.isInteger(m) && Math.abs(m) <= 10) && nums.some((x) => Math.abs(x - m) <= 1e-12 * Math.max(1, Math.abs(m))))
              hits.add(`part ${i + 1} = variabel "${name}"`);
        }
      });
    }
    for (const h of hits)
      out.push(`"${fq.name}": jawaban ${h} yang ikut terbit (karena dipakai di teks soal). Peserta bisa membacanya; hitung jawaban di kolom answer/vars2, bukan di variabel yang ditampilkan.`);
  }
  return out;
}
