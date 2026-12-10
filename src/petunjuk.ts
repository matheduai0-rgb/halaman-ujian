// Halaman "Petunjuk Teknis Ujian" untuk peserta (rute #/petunjuk).
// Jadwal dan tautan Google Form dibaca dari data/index.json, jadi selalu sama dengan halaman ujian.

import type { QuizMeta } from "./types.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const jam = (iso: string) =>
  new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).replace(":", ".");
const tanggal = (iso: string) =>
  new Date(iso).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });

function jadwal(list: QuizMeta[]) {
  const rows = [...list]
    .filter((q) => q.mode === "ujian")
    .sort((a, b) => Date.parse(a.opensAt ?? "") - Date.parse(b.opensAt ?? ""))
    .map((q) => {
      const waktu = q.opensAt && q.closesAt ? `${tanggal(q.opensAt)}<br>${jam(q.opensAt)}–${jam(q.closesAt)} WIB` : "—";
      const form = q.formUrl ? `<a href="${esc(q.formUrl)}" target="_blank" rel="noopener">Google Form ↗</a>` : "—";
      return `<tr>
        <td data-label="Ujian"><span><a href="#/kuis/${esc(q.id)}">${esc(q.title)}</a></span></td>
        <td data-label="Waktu"><span>${waktu}</span></td>
        <td data-label="Pengumpulan"><span>${form}</span></td></tr>`;
    })
    .join("");
  if (!rows) return "<p>Belum ada ujian terjadwal.</p>";
  return `<div class="table-wrap"><table class="jadwal">
    <thead><tr><th>Ujian</th><th>Waktu</th><th>Pengumpulan</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

export function petunjukHTML(list: QuizMeta[]): string {
  return `
  <p><a href="#/">← Daftar ujian</a></p>
  <h1>Petunjuk Teknis Ujian</h1>

  <h2>1. Jadwal</h2>
  ${jadwal(list)}
  <p class="note">Waktu mengikuti jam server, bukan jam perangkat Anda.</p>

  <h2>2. Persiapan</h2>
  <ul>
    <li>Gunakan laptop/komputer dengan browser terbaru (Chrome, Firefox, Edge, atau Safari) dan koneksi internet stabil.</li>
    <li>Siapkan nomor peserta sesuai kartu ujian. <b>Angka-angka soal dibuat khusus untuk nomor peserta Anda</b>; nomor yang salah membuat jawaban Anda dinilai dengan soal milik orang lain.</li>
    <li>Masuk akun Google (diperlukan untuk Google Form).</li>
    <li>Untuk soal esai: siapkan kertas A4, pulpen, dan aplikasi pemindai (mis. Google Drive / Adobe Scan) untuk membuat PDF.</li>
  </ul>

  <h2>3. Membuka soal</h2>
  <ol>
    <li>Buka halaman ujian sebelum waktu mulai. Hitung mundur tampil sampai ujian dibuka.</li>
    <li>Saat ujian dibuka, pengawas mengumumkan <b>sandi soal</b> (mis. <code>K7PM-2QDX-9WTR-HC4N</code>). Huruf besar/kecil tidak berpengaruh.</li>
    <li>Isi nama dan nomor peserta, lalu tekan <b>Mulai mengerjakan</b>. Nomor peserta dikunci setelah Anda mulai menjawab.</li>
  </ol>

  <h2>4. Menjawab</h2>
  <ul>
    <li>Jawaban tersimpan otomatis di browser. Jangan berganti perangkat atau membuka mode penyamaran.</li>
    <li>Isian bilangan: <code>2.5</code> atau <code>2,5</code>; pecahan <code>3/4</code>; notasi ilmiah <code>1.2e-3</code>.</li>
    <li>Isian rumus: <code>*</code> kali, <code>/</code> bagi, <code>^</code> pangkat, <code>sqrt( )</code> akar, <code>pi</code> untuk π. Contoh: <code>3*x^2 + 2*x - 1</code>.</li>
    <li>Kotak yang berwarna merah berarti formatnya belum benar; arahkan kursor ke kotak untuk melihat sebabnya.</li>
    <li>Bila ada kotak <i>satuan</i>, tulis satuannya (mis. <code>m</code>, <code>km</code>, <code>m/s</code>).</li>
  </ul>

  <h2>5. Mengumpulkan jawaban</h2>
  <ol>
    <li>Tekan <b>Buat kode jawaban</b> di bagian bawah halaman soal.</li>
    <li>Tekan <b>Salin kode</b>, buka Google Form, tempelkan ke isian <i>Kode jawaban</i>, lalu kirim.</li>
    <li>Bila menempel gagal, tekan <b>Unduh jawaban (.json)</b> dan unggah file itu ke Google Form.</li>
    <li>Soal esai: pindai semua lembar menjadi <b>satu PDF</b> dan unggah ke Google Form yang sama.</li>
    <li>Boleh mengirim lebih dari sekali; yang dinilai adalah kiriman <b>terakhir</b> sebelum batas waktu.</li>
  </ol>

  <h2>6. Kendala</h2>
  <ul>
    <li>Halaman macet: muat ulang (F5). Jawaban tidak hilang selama perangkat dan browser sama.</li>
    <li>Sandi ditolak: periksa tanda hubung dan karakter yang mirip; tanyakan pengawas.</li>
    <li>Soal menampilkan pesan galat: segera laporkan ke pengawas beserta nomor soal.</li>
  </ul>`;
}
