// Urutan acak yang deterministik dari sebuah "seed" (sama untuk semua peserta),
// sehingga huruf a/b/c/… di halaman dan di PDF selalu cocok.
export function seededOrder(n: number, seed: string): number[] {
  let h = 1779033703 ^ seed.length;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 3432918353), (h = (h << 13) | (h >>> 19));
  const rand = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const LETTERS = "abcdefghijklmnop";

/** Urutan opsi pilihan ganda seperti yang tampil ke peserta. */
export const optionOrder = (quizId: string, qid: string, n: number, shuffle: boolean) =>
  shuffle ? seededOrder(n, quizId + qid) : [...Array(n).keys()];
