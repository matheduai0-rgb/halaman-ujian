// Enkripsi soal dengan sandi (AES-256-GCM, kunci dari PBKDF2-SHA256).
// Dipakai di Node (scripts/convert.ts, scripts/cek.ts) dan di browser (src/main.ts).
import type { Encrypted } from "./types.ts";

/** Iterasi PBKDF2 untuk data baru. Data lama tanpa "iter" dibaca dengan 250.000. */
export const ITER = 600_000;
const LEGACY_ITER = 250_000;
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptJSON(value: unknown, password: string): Promise<Encrypted> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITER);
  const data = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value))),
  );
  return { v: 2, iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) };
}

/** Melempar error jika sandi salah. */
export async function decryptJSON<T>(e: Encrypted, password: string): Promise<T> {
  const key = await deriveKey(password, unb64(e.salt), e.iter ?? LEGACY_ITER);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(e.iv) }, key, unb64(e.data) as BufferSource);
  return JSON.parse(new TextDecoder().decode(plain));
}

// ---------- sandi ----------
// Huruf tanpa yang mudah tertukar (0/O, 1/I/L) agar mudah didiktekan lewat Zoom.
const ALFABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Sandi acak 16 karakter (≈ 79 bit), mis. "K7PM-2QDX-9WTR-HC4N". */
export function makePassword(groups = 4): string {
  const out: string[] = [];
  const buf = crypto.getRandomValues(new Uint32Array(groups * 4));
  for (let g = 0; g < groups; g++)
    out.push([...buf.subarray(g * 4, g * 4 + 4)].map((x) => ALFABET[x % ALFABET.length]).join(""));
  return out.join("-");
}

/** Pesan kesalahan bila sandi terlalu lemah, atau null bila cukup kuat. */
export function weakPassword(pw: string): string | null {
  const t = pw.replace(/[\s-]/g, "");
  if (t.length < 12) return "kurang dari 12 karakter (tanpa spasi/tanda hubung)";
  if (new Set(t.toLowerCase()).size < 6) return "terlalu sedikit karakter berbeda";
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(t)).length;
  if (kinds < 2) return "pakai campuran huruf dan angka";
  return null;
}

/** Sandi yang diketik peserta dinormalkan: huruf besar, spasi dibuang (tanda hubung tetap). */
export const normalizePassword = (pw: string) => pw.trim().toUpperCase().replace(/\s+/g, "");
