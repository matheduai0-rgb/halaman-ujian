import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadQuestionsFrom } from "../scripts/moodle.ts";
import { choiceBoxes, choiceOptions, choiceOrder, gradeFormulas, makeVariant } from "../src/formulas/question.ts";
import type { Formulas } from "../src/types.ts";

const xml = join(dirname(fileURLToPath(import.meta.url)), "pilihan.xml");
const full = loadQuestionsFrom([xml], true) as Formulas[];
const pub = loadQuestionsFrom([xml], false) as Formulas[];
const [mcs, drop] = full;
const QUIZ = "uji";

test("sintaks kotak pilihan", () => {
  const m = choiceBoxes("{_0:PP:MCS} {_1} {_2:x} {_3:y:MC} {_4:z:MCE} {_5:w:MCES} {_u}");
  assert.deepEqual([...m.keys()], [0, 2, 3, 4, 5]);
  assert.deepEqual(m.get(0), { varName: "PP", dropdown: false, shuffle: true });
  assert.deepEqual(m.get(2), { varName: "x", dropdown: true, shuffle: false });
  assert.deepEqual(m.get(3), { varName: "y", dropdown: false, shuffle: false });
  assert.deepEqual(m.get(4), { varName: "z", dropdown: true, shuffle: false });
  assert.deepEqual(m.get(5), { varName: "w", dropdown: true, shuffle: true });
});

test("daftar pilihan ikut terbit, kunci tidak; skrip dibuang", () => {
  const s = JSON.stringify(pub);
  assert.ok(!s.includes("kunci"));
  assert.ok(!s.includes("<script"));
  assert.ok(pub[0].varsGlobal.includes("PP"));
  // opsi pada varian terbit sama dengan varian penilai
  for (const nomor of ["A1", "B2", "C3"]) {
    const a = choiceOptions(makeVariant(mcs, QUIZ, nomor, true), 0, { varName: "PP", dropdown: false, shuffle: true });
    const b = choiceOptions(makeVariant(pub[0], QUIZ, nomor), 0, { varName: "PP", dropdown: false, shuffle: true });
    assert.deepEqual(a, b);
    assert.match(a[0], /^\\\(-\d+\\\)$/); // "\(-13\)"
  }
});

test("urutan acak (S) deterministik per peserta, tanpa S tetap", () => {
  const o1 = choiceOrder(QUIZ, "q1", "a 1", 0, 0, 5, true);
  assert.deepEqual(o1, choiceOrder(QUIZ, "q1", "A1", 0, 0, 5, true));
  assert.deepEqual([...o1].sort(), [0, 1, 2, 3, 4]);
  const all = new Set(["A1", "A2", "A3", "A4", "A5", "A6"].map((n) => choiceOrder(QUIZ, "q1", n, 0, 0, 5, true).join()));
  assert.ok(all.size > 1);
  assert.deepEqual(choiceOrder(QUIZ, "q1", "A1", 0, 0, 5, false), [0, 1, 2, 3, 4]);
});

test("menilai kotak pilihan (indeks pada daftar asli)", () => {
  assert.equal(gradeFormulas(mcs, QUIZ, "A1", { "0_0": "2" }).fraction, 1);
  assert.equal(gradeFormulas(mcs, QUIZ, "A1", { "0_0": "0" }).fraction, 0);
  const bad = gradeFormulas(mcs, QUIZ, "A1", { "0_0": "7" });
  assert.equal(bad.fraction, 0);
  assert.match(bad.parts[0].note, /pilihan tidak valid/);
  assert.match(gradeFormulas(mcs, QUIZ, "A1", {}).parts[0].model, /^2 \[\\\(\d+\\\)\]$/);
});

test("dropdown + isian dalam satu part, nilai parsial", () => {
  const a = makeVariant(drop, QUIZ, "Z9", true).random.get("a") as number;
  assert.equal(gradeFormulas(drop, QUIZ, "Z9", { "0_0": "0", "0_1": String(a + 1) }).fraction, 1);
  assert.equal(gradeFormulas(drop, QUIZ, "Z9", { "0_0": "1", "0_1": String(a + 1) }).fraction, 0.5);
  assert.match(gradeFormulas(drop, QUIZ, "Z9", {}).parts[0].model, /^0 \[naik\]; \d+$/);
});
