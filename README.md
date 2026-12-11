# Halaman Ujian

Situs ujian statis bergaya Moodle untuk GitHub Pages. Soal diambil dari **file XML ekspor Moodle**, termasuk soal **Formulas (qtype_formulas)** berparameter, dengan angka yang berbeda untuk tiap peserta.

- **Soal terenkripsi.** Yang terbit hanya `public/data/*.json`, dienkripsi dengan AES-256-GCM (kunci dari PBKDF2-SHA256, 600.000 iterasi). Sandinya diumumkan saat ujian dimulai.
- **Kunci jawaban tidak pernah terbit** pada mode ujian. Untuk soal Formulas, variabel yang menghitung jawaban dipangkas otomatis. Yang ikut terbit hanya variabel yang tampil di teks soal.
- **Jawaban dikirim sebagai kode teks** (`HSU1:…`) yang ditempel ke Google Form. Unduhan `.json` tersedia sebagai cadangan.
- **Penilaian otomatis** dijalankan dengan `npm run nilai`. Skrip ini memakai evaluator yang sama dengan browser, jadi varian soal dan nilainya identik. Hasilnya berupa CSV/JSON yang bisa diolah di Python.

## Batas keamanan (baca!)

Situs ini statis, tanpa server. Siapa pun bisa mengunduh berkas soal yang terenkripsi. Keamanannya bertumpu pada empat hal:

1. **Sandi kuat** yang dibuat dengan `npm run sandi` (±79 bit). `npm run soal` menolak sandi yang lemah.
2. **Sandi baru tiap ujian**, diumumkan tepat saat ujian dibuka. Sebelum itu berkasnya tidak bisa dibaca.
3. **Kunci tidak pernah ada di browser.** Setelah soal dibuka pun peserta hanya melihat soal, bukan jawaban.
4. **Varian dibangkitkan ulang dari nomor peserta saat menilai.** Kalau nomor di kode jawaban diganti, kiriman itu ditandai `varian-tak-cocok`.

Yang **tidak** bisa dicegah tanpa server:

- Setelah sandi diumumkan, soal bisa disebarkan.
- Kode jawaban bisa dibuat-buat. Checksum hanya mendeteksi kode yang rusak atau terpotong, dan penilaian tetap memakai kunci di komputer Anda.

Soal asli (`soal/*.xml`) dan daftar peserta **tidak pernah di-commit** (lihat `.gitignore`). Workflow deploy juga menolak kalau keduanya ikut ter-commit.

Opsional: agar kode dan riwayat commit pun tersembunyi, simpan repo ini sebagai **privat**, lalu biarkan GitHub Actions menerbitkan `dist/` ke repo Pages publik yang terpisah.

## Alur kerja

```bash
npm install
```

1. **Ekspor soal dari Moodle.** Buka Bank soal, lalu Ekspor dengan format *Moodle XML*. Simpan hasilnya di `soal/` (tidak ter-commit).
2. **Atur kuis** di `soal/kuis.json`:

   ```json
   {
     "id": "uts-kalkulus",
     "title": "UTS Kalkulus",
     "files": ["bab1.xml", "bab2.xml"],
     "mode": "ujian",
     "opensAt": "2027-03-10T08:00:00+07:00",
     "closesAt": "2027-03-10T09:40:00+07:00",
     "formUrl": "https://docs.google.com/forms/d/e/…/viewform",
     "sandi": true
   }
   ```

   - `mode` bernilai `"ujian"` (tanpa kunci) atau `"latihan"` (kunci ikut terbit, ada tombol *Periksa jawaban*).
   - `essayMode` bernilai `"kertas"` (default; esai ditulis di kertas, dipindai, lalu diunggah) atau `"ketik"`.
3. **Coba di komputer sendiri** (sandi `pratinjau`, ujian dibuka 30 detik kemudian):

   ```bash
   npm run pratinjau
   ```

4. **Buat sandi dan terbitkan:**

   ```bash
   npm run sandi            # salin baris export … ke terminal; simpan sandinya di pengelola sandi
   npm run soal             # menulis public/data/ (terenkripsi)
   git add public/data soal/kuis.json && git commit -m "Soal UTS" && git push
   ```

   GitHub Actions menjalankan tes, build, lalu menerbitkan ke GitHub Pages. Aktifkan sekali di *Settings → Pages → Source: GitHub Actions*.
5. **Periksa situs yang sudah terbit:**

   ```bash
   SANDI_UTS_KALKULUS='…' npm run cek -- https://<user>.github.io/<repo>/
   ```

## Google Form

Buat satu Form per ujian dengan isian berikut:

- **Kode jawaban.** Pakai jenis *Paragraf*, wajib diisi.
- **Unggah file** (opsional, tidak wajib). Untuk PDF esai atau cadangan `.json`.

Respons masuk ke Google Sheet. Stempel waktu Form menjadi bukti tepat waktu. Peserta boleh mengirim lebih dari sekali, dan yang dinilai adalah kiriman terakhir yang tepat waktu.

## Penilaian

```bash
# Sheet respons → File → Download → CSV
npm run nilai -- uts-kalkulus --sheet respons.csv
# + cadangan JSON dari Drive, + daftar peserta
npm run nilai -- uts-kalkulus --sheet respons.csv --json unduhan-drive/ --peserta soal/peserta.csv
```

Hasilnya `hasil-<id>.csv` (satu baris per peserta: total, nilai dan jawaban per soal, kolom `tanda`) dan `hasil-<id>.json` (rincian per bagian soal Formulas: nilai, jawaban acuan, catatan).

| tanda | arti |
|---|---|
| `ganda(n)` | mengirim n kali; yang dinilai kiriman terakhir yang tepat waktu |
| `terlambat` | stempel waktu setelah `closesAt` |
| `varian-tak-cocok` | nomor di kode ≠ nomor saat mengerjakan (atau soal diubah). **Periksa** |
| `versi-soal-beda` | soal di `soal/*.xml` berubah setelah diterbitkan |
| `nomor-tak-dikenal` / `tidak-mengirim` | dibandingkan dengan `--peserta` (CSV berkolom `nomor`, `nama`) |
| `waktu-dari-kode` | tidak ada stempel waktu Form; waktu diambil dari kode (bisa dipalsukan) |

Mengolah hasil di Python:

```python
import pandas as pd, json, base64
df = pd.read_csv("hasil-uts-kalkulus.csv")
# membaca satu kode jawaban secara langsung:
body = kode.split(":", 1)[1].rsplit(".", 1)[0]
data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
```

## Soal Formulas yang didukung

Contoh lengkap ada di [`contoh/contoh-formulas.xml`](contoh/contoh-formulas.xml).

- **Variabel acak**, mis. `a = {1:10}; b = {2, 4, 8}; c = shuffle([1,2,3]);`. Batas atas range **tidak termasuk**: `{1:10}` berarti 1–9. Nilainya dipilih dengan RNG terseed `kuis|soal|nomor-peserta`.
- **Variabel global dan lokal (vars1/vars2).** Didukung aritmetika, `**`/`^`, perbandingan, `&& || !`, `?:`, list, range `[a:b:langkah]`, indeks, `[p, q] = …`, `for (i:[0:n]) { … }`, dan komentar `#`.
- **Fungsi:**
  - trigonometri, hiperbolik, `sqrt exp ln log log10 lg lb abs floor ceil round sigfig fmod pow pi sign min max`
  - `fact ncr npr gcd lcm modpow normcdf normpdf binomialpdf binomialcdf`
  - `len count fill sum concat join str sort inv pick map shuffle`
- **Teks:**
  - `{a}`, `{a[0]}` dan `{=ekspresi}` untuk menampilkan nilai.
  - `{#1}` untuk posisi bagian.
  - `{_0}`, `{_1}`, … untuk kotak isian dan `{_u}` untuk satuan.
  - Bagian tanpa placeholder ditaruh di akhir. Kotak yang tidak disebut di teks ditambahkan di belakangnya.
  - **Kotak pilihan** dari variabel list: `{_0:daftar}` atau `{_0:daftar:MCE}` (dropdown), `{_0:daftar:MC}` (tombol radio), akhiran `S` untuk mengacak urutan (`MCS`, `MCES`). Urutan acaknya berbeda per peserta, dan tetap sama saat dinilai. Kolom *answer* berisi **indeks** opsi yang benar pada daftar asli (mulai dari 0), sama seperti di Moodle. Opsi boleh berisi LaTeX, mis. `join("", "\\(", str(U), "\\)")`; pada dropdown LaTeX tampil sebagai teks, jadi pakai `:MC`/`:MCS` untuk opsi berumus.
- **Jenis jawaban:**
  - `0` bilangan (`2,5` atau `2.5`)
  - `10` ekspresi numerik (`3/4`, `2^0.5`)
  - `100` formula numerik (dengan `sqrt`, `sin`, …)
  - `1000` formula aljabar, dibandingkan di 12 titik acak dari domain `x = {…}`. Jawaban acuannya ditulis sebagai string, mis. `"3*x^2 + 1"`.
- **Kriteria benar (`correctness`):** dapat memakai `_err`, `_relerr`, `_0`, `_1`, …, `_a`, `_r`, `_diff`. Default-nya `_relerr < 0.01`. Hasil bilangan 0–1 berarti nilai parsial.
- **Satuan (`postunit`):**
  - Satuan alternatif dipisah `=`, mis. `m/s = m s^-1`.
  - Dengan `ruleid` 1, awalan SI diterima dan dikonversi (`km`, `cm^2`, …).
  - `unitpenalty` mengurangi nilai kalau satuannya salah.

Tag `<script>` di teks soal Moodle dibuang saat konversi (halaman ini tidak menjalankannya).

**Belum didukung:** `otherrule` (konversi satuan tambahan) dan *penalty*/percobaan berulang.

⚠️ **Jangan tampilkan jawaban di teks soal.** `npm run soal` memberi peringatan kalau ada variabel terbit yang nilainya sama dengan jawaban acuan. Hitung jawaban di variabel global yang **tidak** dipakai di teks, atau langsung di kolom *answer*.

## Tes

```bash
npm test     # evaluator, penilaian Formulas, kode jawaban
```

Kalau tes *RNG stabil* gagal, berarti algoritme acaknya berubah dan peserta yang sudah mengerjakan akan mendapat varian berbeda saat dinilai. Jangan ubah algoritme itu di tengah masa ujian.
