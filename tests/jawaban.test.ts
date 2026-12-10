import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeSubmission, encodeSubmission, PREFIX } from "../src/jawaban.ts";
import type { Submission } from "../src/types.ts";

const sub: Submission = {
  v: 1, kuis: "k", versi: "abc", nomor: "P001", nama: "Siti Ñúñez ✓", hashVarian: "00ff", waktu: "2027-01-01T00:00:00Z",
  ans: { q1: 2, q2: [0, 1], q3: { "0_0": "3/4", "0_u": "m" }, q4: "teks\nbaris" },
};

test("kode jawaban: bolak-balik", async () => {
  const code = await encodeSubmission(sub);
  assert.ok(code.startsWith(PREFIX));
  assert.deepEqual(await decodeSubmission(code), sub);
  // spasi/baris baru dan teks di sekitarnya diabaikan
  assert.deepEqual(await decodeSubmission(`  kode saya:\n${code.slice(0, 20)}\n ${code.slice(20)} `), sub);
});

test("kode jawaban: rusak/terpotong ketahuan", async () => {
  const code = await encodeSubmission(sub);
  await assert.rejects(decodeSubmission(code.slice(0, -12)), /checksum|terpotong/);
  const body = code.slice(PREFIX.length);
  const tampered = PREFIX + (body[0] === "A" ? "B" : "A") + body.slice(1);
  await assert.rejects(decodeSubmission(tampered), /checksum/);
  await assert.rejects(decodeSubmission("halo"), /awalan/);
});

test("kode jawaban: dapat dibaca cara Python (base64url standar)", async () => {
  const code = await encodeSubmission(sub);
  const body = code.split(":")[1].split(".")[0];
  const json = Buffer.from(body, "base64url").toString("utf8");
  assert.deepEqual(JSON.parse(json), sub);
});
