import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadQuestionsFrom } from "../scripts/moodle.ts";
import { gradeFormulas, makeVariant, parseResponse, unitFactor, validate, variantCanon } from "../src/formulas/question.ts";
import type { Formulas } from "../src/types.ts";

const xml = join(dirname(fileURLToPath(import.meta.url)), "..", "contoh", "contoh-formulas.xml");
const full = loadQuestionsFrom([xml], true).filter((q): q is Formulas => q.type === "formulas");
const pub = loadQuestionsFrom([xml], false).filter((q): q is Formulas => q.type === "formulas");
const [gerak, garis, turunan] = full;
const QUIZ = "uji";

test("data terbit tidak memuat kunci / variabel jawaban", () => {
  const s = JSON.stringify(pub);
  assert.ok(!s.includes('"key"'));
  assert.ok(!s.includes("s = v * t"));
  assert.ok(!s.includes("x0"));
  assert.ok(!s.includes("k*n*x^(n-1)"));
  // domain variabel aljabar tetap terbit (perlu untuk validasi jawaban)
  assert.equal(pub[2].varsGlobal, "x = {-5:6};");
});

test("varian terbit = varian penilai (nilai acak sama)", () => {
  for (const nomor of ["P001", "p 001", "X9"]) {
    for (let i = 0; i < full.length; i++) {
      const a = makeVariant(full[i], QUIZ, nomor, true).random;
      const b = makeVariant(pub[i], QUIZ, nomor, false).random;
      assert.deepEqual([...a], [...b]);
    }
    assert.equal(variantCanon(full, QUIZ, nomor), variantCanon(pub, QUIZ, nomor));
  }
  // nomor dinormalkan (spasi & huruf kecil)
  assert.equal(variantCanon(pub, QUIZ, "p 001"), variantCanon(pub, QUIZ, "P001"));
});

test("bilangan + satuan (awalan SI, penalti satuan)", () => {
  const v = makeVariant(gerak, QUIZ, "A1", true);
  const s = v.global.get("s") as number;
  const ok = gradeFormulas(gerak, QUIZ, "A1", { "0_0": String(s), "0_u": "m", "1_0": `${s}/1000` });
  assert.equal(ok.fraction, 1);
  const km = gradeFormulas(gerak, QUIZ, "A1", { "0_0": String(s / 1000), "0_u": "km" });
  assert.equal(km.parts[0].fraction, 1);
  const noUnit = gradeFormulas(gerak, QUIZ, "A1", { "0_0": String(s), "0_u": "" });
  assert.equal(noUnit.parts[0].fraction, 0.5); // unitpenalty 0.5
  const wrong = gradeFormulas(gerak, QUIZ, "A1", { "0_0": String(s + 7), "0_u": "m" });
  assert.equal(wrong.parts[0].fraction, 0);
  // jawaban peserta lain (varian lain) dinilai dengan varian peserta itu sendiri
  const other = makeVariant(gerak, QUIZ, "A2", true).global.get("s") as number;
  if (other !== s) assert.equal(gradeFormulas(gerak, QUIZ, "A1", { "0_0": String(other), "0_u": "m" }).parts[0].fraction, 0);
});

test("dua kotak isian & ekspresi numerik", () => {
  const v = makeVariant(garis, QUIZ, "B7", true);
  const x0 = v.global.get("x0") as number, y0 = v.global.get("y0") as number;
  assert.equal(gradeFormulas(garis, QUIZ, "B7", { "0_0": String(x0), "0_1": String(y0) }).fraction, 1);
  // pecahan tepat juga diterima
  const a = v.random.get("a") as number, b = v.random.get("b") as number, c = v.random.get("c") as number, d = v.random.get("d") as number;
  assert.equal(gradeFormulas(garis, QUIZ, "B7", { "0_0": `(${d}-(${b}))/${a + c}`, "0_1": String(y0) }).fraction, 1);
  assert.equal(gradeFormulas(garis, QUIZ, "B7", { "0_0": String(x0) }).fraction, 0);
});

test("formula aljabar", () => {
  const v = makeVariant(turunan, QUIZ, "C3", true);
  const k = v.random.get("k") as number, n = v.random.get("n") as number, m = v.random.get("m") as number;
  const good = [`${k * n}*x^${n - 1} + ${m}`, `${k * n}x^${n - 1}+${m}`, `${m} + ${k}*${n}*x^(${n}-1)`];
  for (const g of good) assert.equal(gradeFormulas(turunan, QUIZ, "C3", { "0_0": g }).fraction, 1, g);
  assert.equal(gradeFormulas(turunan, QUIZ, "C3", { "0_0": `${k}*x^${n}` }).fraction, 0);
  const bad = gradeFormulas(turunan, QUIZ, "C3", { "0_0": "y + 1" });
  assert.equal(bad.fraction, 0);
  assert.match(bad.parts[0].note, /tidak dikenal/);
});

test("validasi jawaban peserta", () => {
  assert.equal(validate("2,5", 0, []), null);
  assert.ok(validate("2+3", 0, []));
  assert.equal(validate("3/4 + 2^0.5", 10, []), null);
  assert.ok(validate("sqrt(2)", 10, []));
  assert.equal(validate("sqrt(2)", 100, []), null);
  assert.equal(validate("2x+1", 1000, ["x"]), null);
  assert.ok(validate("2y", 1000, ["x"]));
  assert.ok(validate("a", 10, []));
  assert.equal(parseResponse("  ", 0), null);
});

test("satuan", () => {
  assert.equal(unitFactor("m", "m", 1), 1);
  assert.equal(unitFactor("km", "m", 1), 1000);
  assert.equal(unitFactor("cm^2", "m^2", 1), 1e-4);
  assert.equal(unitFactor("km/s", "m/s", 1), 1000);
  assert.equal(unitFactor("m s^-1", "m/s = m s^-1", 1), 1);
  assert.equal(unitFactor("km", "m", 0), null);
  assert.equal(unitFactor("kg", "m", 1), null);
});
