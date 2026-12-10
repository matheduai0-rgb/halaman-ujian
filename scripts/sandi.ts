// Membuat sandi acak yang kuat untuk tiap kuis bersandi di soal/kuis.json.
//
//   npm run sandi
//
// Hasilnya berupa baris "export SANDI_…='…'" untuk ditempel ke terminal sebelum `npm run soal`.
// Simpan sandi di pengelola sandi; JANGAN di-commit. Peserta boleh mengetik huruf kecil/besar.

import { loadEntries } from "./moodle.ts";
import { makePassword } from "../src/crypto.ts";

const sandiVar = (id: string) => `SANDI_${id.toUpperCase().replace(/-/g, "_")}`;
for (const e of loadEntries().filter((x) => x.sandi)) console.log(`export ${sandiVar(e.id)}='${makePassword()}'`);
