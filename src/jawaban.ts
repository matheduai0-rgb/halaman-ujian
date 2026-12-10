// "Kode jawaban": seluruh lembar jawaban dalam satu baris teks yang ditempel peserta
// ke isian Google Form, mis.  HSU1:eyJ2IjoxLC…​.9f3a01bc
//
//   HSU1:  awalan versi
//   …      JSON lembar jawaban, UTF-8, base64url
//   .xxxx  8 digit heks pertama SHA-256 dari bagian base64 (mendeteksi kode terpotong/salah tempel)
//
// Checksum ini BUKAN tanda tangan: tidak mencegah pemalsuan (mustahil tanpa server).
// Yang mencegah kecurangan: kunci tidak pernah ada di browser, dan penilai membangkitkan ulang
// varian soal dari nomor peserta.
//
// Membaca kode di Python:
//   import base64, json
//   body = kode.split(":", 1)[1].rsplit(".", 1)[0]
//   data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))

import type { Formulas, Question, Submission } from "./types.ts";
import { variantCanon } from "./formulas/question.ts";

export const PREFIX = "HSU1:";

const enc = new TextEncoder();
async function sha256hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s: string): Uint8Array {
  const b = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
}

export async function encodeSubmission(sub: Submission): Promise<string> {
  const body = toB64url(enc.encode(JSON.stringify(sub)));
  return `${PREFIX}${body}.${(await sha256hex(body)).slice(0, 8)}`;
}

export class KodeError extends Error {}

/** Baca kode jawaban. Spasi/baris baru di dalam kode diabaikan (sering muncul saat disalin). */
export async function decodeSubmission(code: string): Promise<Submission> {
  const t = code.replace(/\s+/g, "");
  const at = t.indexOf(PREFIX);
  if (at < 0) throw new KodeError("bukan kode jawaban (awalan HSU1: tidak ada)");
  const rest = t.slice(at + PREFIX.length);
  const dot = rest.lastIndexOf(".");
  if (dot < 0) throw new KodeError("kode terpotong (checksum tidak ada)");
  const body = rest.slice(0, dot), sum = rest.slice(dot + 1, dot + 9);
  if ((await sha256hex(body)).slice(0, 8) !== sum.toLowerCase()) throw new KodeError("kode rusak atau terpotong (checksum tidak cocok)");
  try {
    const sub = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (sub?.v !== 1 || typeof sub.kuis !== "string" || typeof sub.ans !== "object") throw new Error();
    return sub;
  } catch {
    throw new KodeError("isi kode tidak valid");
  }
}

/** Sidik varian peserta (16 heks), "" bila kuis tanpa soal Formulas. */
export async function hashVarian(questions: Question[], quizId: string, nomor: string): Promise<string> {
  const fq = questions.filter((q): q is Formulas => q.type === "formulas");
  if (!fq.length) return "";
  return (await sha256hex(variantCanon(fq, quizId, nomor))).slice(0, 16);
}
