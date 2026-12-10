import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evalExpr, fmtNumber, makeRng, newScope, pruneProgram, run, splitStatements, FormulasError, roundHalfAway,
} from "../src/formulas/lang.ts";

const g = (src: string) => run(src, newScope(makeRng("t"), "global")).vars;
const e = (src: string) => evalExpr(src, newScope(makeRng("t"), "global"));

test("aritmetika & presedensi", () => {
  assert.equal(e("1 + 2 * 3"), 7);
  assert.equal(e("(1 + 2) * 3"), 9);
  assert.equal(e("2 ** 3 ** 2"), 512);
  assert.equal(e("2 ^ 10"), 1024);
  assert.equal(e("-2 ** 2"), -4);
  assert.equal(e("2 ** -1"), 0.5);
  assert.equal(e("7 % 3"), 1);
  assert.equal(e("1 < 2 && 3 > 4"), 0);
  assert.equal(e("1 < 2 || 3 > 4"), 1);
  assert.equal(e("!0"), 1);
  assert.equal(e("1 == 1 ? 10 : 20"), 10);
  assert.equal(e('"a" + "b"'), "ab");
});

test("list, range, indeks", () => {
  assert.deepEqual(e("[1:5]"), [1, 2, 3, 4]);
  assert.deepEqual(e("[0:1:0.25]"), [0, 0.25, 0.5, 0.75]);
  assert.deepEqual(e("[1, 2, 5:7]"), [1, 2, 5, 6]);
  assert.equal(e("[10, 20, 30][1]"), 20);
  const v = g("a = [1,2,3]; a[1] = 9; [p, q] = [4, 5];");
  assert.deepEqual(v.get("a"), [1, 9, 3]);
  assert.equal(v.get("q"), 5);
});

test("fungsi", () => {
  assert.equal(e("sqrt(16)"), 4);
  assert.equal(e("fact(5)"), 120);
  assert.equal(e("ncr(5, 2)"), 10);
  assert.equal(e("npr(5, 2)"), 20);
  assert.equal(e("gcd(12, 18)"), 6);
  assert.equal(e("lcm(4, 6)"), 12);
  assert.equal(e("round(2.5)"), 3);
  assert.equal(e("round(-2.5)"), -3);
  assert.equal(e("round(1.005, 2)"), 1.01);
  assert.equal(e("sum([1,2,3])"), 6);
  assert.equal(e("len([1,2,3])"), 3);
  assert.deepEqual(e("fill(3, 0)"), [0, 0, 0]);
  assert.deepEqual(e('map("*", [1,2,3], 2)'), [2, 4, 6]);
  assert.deepEqual(e('map("sqrt", [1,4,9])'), [1, 2, 3]);
  assert.deepEqual(e("sort([3,1,2])"), [1, 2, 3]);
  assert.equal(e("pick(1, 10, 20, 30)"), 20);
  assert.equal(e("pick(9, [10, 20])"), 10);
  assert.equal(e('join(",", [1,2])'), "1,2");
  assert.equal(e("modpow(3, 200, 7)"), 2);
  assert.ok(Math.abs((e("normcdf(0, 0, 1)") as number) - 0.5) < 1e-9);
  assert.equal(e("log(8, 2)"), 3);
  assert.equal(e("pi"), Math.PI);
  assert.equal(e("pi()"), Math.PI);
  assert.equal(roundHalfAway(0.125, 2), 0.13);
});

test("for", () => {
  const v = g("s = 0; for (i:[1:5]) { s = s + i; } t = 0; for (j:[0:3]) t = t + 2;");
  assert.equal(v.get("s"), 10);
  assert.equal(v.get("t"), 6);
});

test("komentar", () => {
  assert.equal(g("a = 1; # komentar ; b = 2\nc = 3;").get("c"), 3);
});

test("galat yang jelas", () => {
  assert.throws(() => e("1/0"), FormulasError);
  assert.throws(() => e("foo(1)"), /tidak dikenal/);
  assert.throws(() => e("[1,2][5]"), /di luar/);
  assert.throws(() => e("zz + 1"), /belum didefinisikan/);
  assert.throws(() => g("a = 1 b = 2"), /diharapkan ";"/);
});

test("variabel acak terseed: deterministik & dalam himpunan", () => {
  const draw = (seed: string) => run("a = {1:10}; b = {2, 4, 8}; c = shuffle([1,2,3,4]);", newScope(makeRng(seed), "random")).vars;
  const x = draw("kuis|q1|P001"), y = draw("kuis|q1|P001"), z = draw("kuis|q1|P002");
  assert.deepEqual([...x], [...y]);
  assert.ok((x.get("a") as number) >= 1 && (x.get("a") as number) <= 9);
  assert.ok([2, 4, 8].includes(x.get("b") as number));
  assert.deepEqual([...(x.get("c") as number[])].sort(), [1, 2, 3, 4]);
  // nomor berbeda → (hampir pasti) varian berbeda di salah satu variabel
  const many = new Set(Array.from({ length: 20 }, (_, i) => JSON.stringify([...draw(`k|q|P${i}`)])));
  assert.ok(many.size > 10);
  assert.ok(z);
});

test("RNG stabil antar versi (nilai tetap)", () => {
  const r = makeRng("halaman-ujian");
  const vals = [r(), r(), r()].map((x) => x.toFixed(10));
  // Jika ini gagal, algoritme RNG berubah: varian peserta yang sudah mengerjakan akan berbeda!
  assert.deepEqual(vals, ["0.4226021825", "0.8778446072", "0.8497871910"]);
});

test("himpunan pada mode global = variabel aljabar", () => {
  const v = g("x = {1:5};");
  assert.deepEqual(v.get("x"), { set: [1, 2, 3, 4] });
  assert.throws(() => g("x = {1:5}; y = x + 1;"), /aljabar/);
});

test("format bilangan", () => {
  assert.equal(fmtNumber(0.1 + 0.2), "0.3");
  assert.equal(fmtNumber(3), "3");
  assert.equal(fmtNumber(-1.5), "-1.5");
  assert.equal(fmtNumber(1e-7), "1e-7");
});

test("pemangkasan program: kunci tidak ikut", () => {
  const src = "c = a * b; d = c + 1; s = 2 * a; for (i:[0:2]) { t = i; }";
  assert.deepEqual(splitStatements(src), ["c = a * b;", "d = c + 1;", "s = 2 * a;", "for (i:[0:2]) { t = i; }"]);
  const { src: out } = pruneProgram(src, new Set(["s"]));
  assert.equal(out, "s = 2 * a;");
  const { src: out2 } = pruneProgram(src, new Set(["d"]));
  assert.equal(out2, "c = a * b;\nd = c + 1;");
});
