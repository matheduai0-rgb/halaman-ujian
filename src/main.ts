import "katex/dist/katex.min.css";
import renderMathInElement from "katex/contrib/auto-render";
import "./style.css";
import type { AnswerSheet, Answer, Formulas, FormulasAnswer, Question, Quiz, QuizMeta, Submission } from "./types.ts";
import { grade } from "./grade.ts";
import { decryptJSON, normalizePassword } from "./crypto.ts";
import {
  ANSWER_TYPES, algebraicVars, choiceBoxes, choiceOptions, choiceOrder, gradeFormulas, layout, makeVariant, normNomor, partHtml, validate, type ChoiceBox, type Variant,
} from "./formulas/question.ts";
import { encodeSubmission, hashVarian } from "./jawaban.ts";
import { LETTERS, optionOrder } from "./shuffle.ts";
import { petunjukHTML } from "./petunjuk.ts";

const app = document.getElementById("app")!;

// ---------- util ----------
function renderMath(el: HTMLElement) {
  renderMathInElement(el, {
    delimiters: [
      { left: "$$", right: "$$", display: true },
      { left: "\\[", right: "\\]", display: true },
      { left: "\\(", right: "\\)", display: false },
      { left: "$", right: "$", display: false },
    ],
    throwOnError: false,
  });
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & Record<string, any> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function getJSON<T>(path: string): Promise<T> {
  const r = await fetch(path, { cache: "no-store" });
  if (!r.ok) throw new Error(`Gagal memuat ${path}`);
  return r.json();
}

// ---------- waktu: pakai jam server (header Date), bukan jam perangkat peserta ----------
let clockOffset = 0;
const clockReady = fetch(location.pathname, { method: "HEAD", cache: "no-store" })
  .then((r) => {
    const d = Date.parse(r.headers.get("Date") ?? "");
    if (!isNaN(d)) clockOffset = d - Date.now();
  })
  .catch(() => {});
const now = () => Date.now() + clockOffset;

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

function fmtDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (d ? `${d} hari ` : "") + `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
}

type Phase = "belum" | "buka" | "tutup";
function phaseOf(m: QuizMeta): Phase {
  const t = now();
  if (m.opensAt && t < Date.parse(m.opensAt)) return "belum";
  if (m.closesAt && t >= Date.parse(m.closesAt)) return "tutup";
  return "buka";
}

let ticker: number | undefined;
function tick(fn: () => void) {
  clearInterval(ticker);
  fn();
  ticker = window.setInterval(fn, 1000);
}

// ---------- penyimpanan jawaban (localStorage) ----------
const storeKey = (id: string) => `halaman-ujian:${id}`;
const pwKey = (id: string) => `halaman-ujian:sandi:${id}`;
const load = (id: string): AnswerSheet =>
  JSON.parse(localStorage.getItem(storeKey(id)) ?? "null") ?? { kuis: id, peserta: { nama: "", nim: "" }, ans: {} };
const save = (id: string, s: AnswerSheet) => localStorage.setItem(storeKey(id), JSON.stringify(s));

// ---------- halaman daftar kuis ----------
function scheduleText(m: QuizMeta) {
  if (!m.opensAt && !m.closesAt) return "";
  return [m.opensAt && `Dibuka ${fmtTime(m.opensAt)}`, m.closesAt && `ditutup ${fmtTime(m.closesAt)}`].filter(Boolean).join(", ");
}

async function showHome() {
  const list = await getJSON<QuizMeta[]>("data/index.json");
  await clockReady;
  const label: Record<Phase, string> = { belum: "belum dibuka", buka: "sedang dibuka", tutup: "sudah ditutup" };
  app.replaceChildren(
    ...(list.some((q) => q.pratinjau) ? [h("p", { className: "pratinjau" }, "MODE PRATINJAU LOKAL — jadwal digeser, sandi: pratinjau")] : []),
    h("div", { className: "instructions" }, "Baca ", h("a", { href: "#/petunjuk" }, h("b", {}, "Petunjuk Teknis Ujian")), " sebelum ujian dimulai."),
    h("h1", {}, "Daftar Ujian"),
    h(
      "ul",
      { className: "quiz-list" },
      ...list.map((q) =>
        h(
          "li",
          {},
          h("div", {}, h("a", { href: `#/kuis/${q.id}` }, q.title), h("div", { className: "sched" }, scheduleText(q))),
          h("span", { className: `badge ${phaseOf(q)}` }, `${q.count} soal · ${label[phaseOf(q)]}`),
        ),
      ),
    ),
  );
}

// ---------- soal Formulas ----------
const BOX_HINT: Record<number, string> = { 0: "bilangan", 10: "mis. 3/4", 100: "mis. sqrt(2)/2", 1000: "rumus" };

/**
 * Kotak pilihan Formulas ({_0:daftar:MC} dsb.): tombol radio atau dropdown.
 * Nilai yang disimpan = indeks opsi pada daftar asli (teks "0", "1", …).
 */
function choiceEl(
  q: Formulas, v: Variant, quizId: string, nomor: string, i: number, b: number, c: ChoiceBox,
  key: string, value: string, locked: boolean, set: (val: string) => void,
): HTMLElement {
  let opts: string[];
  try {
    opts = choiceOptions(v, i, c);
  } catch (e) {
    return h("span", { className: "ferror" }, `[kotak pilihan: ${(e as Error).message}]`);
  }
  const order = choiceOrder(quizId, q.id, nomor, i, b, opts.length, c.shuffle);
  const label = `pilihan bagian ${i + 1}`;
  if (c.dropdown) {
    // <option> tidak bisa memuat HTML/LaTeX: tampilkan teksnya saja.
    const sel = h("select", { className: "fchoice", disabled: locked },
      h("option", { value: "" }, "— pilih —"),
      ...order.map((orig) => {
        const tmp = document.createElement("div");
        tmp.innerHTML = opts[orig];
        return h("option", { value: String(orig), selected: value === String(orig) }, tmp.textContent ?? "");
      }));
    sel.setAttribute("aria-label", label);
    sel.addEventListener("change", () => set(sel.value));
    return sel;
  }
  const box = h("div", { className: "options fchoices" });
  box.setAttribute("role", "radiogroup");
  box.setAttribute("aria-label", label);
  order.forEach((orig, k) => {
    const input = h("input", { type: "radio", name: `${q.id}-${key}`, checked: value === String(orig), disabled: locked });
    input.addEventListener("change", () => set(String(orig)));
    const lab = h("label", { className: "option" }, input, h("b", {}, `${LETTERS[k]}. `));
    lab.insertAdjacentHTML("beforeend", `<span>${opts[orig]}</span>`);
    box.append(lab);
  });
  if (!locked) {
    const clear = h("button", { className: "link", type: "button" }, "Kosongkan pilihan");
    clear.addEventListener("click", () => {
      box.querySelectorAll("input").forEach((x) => (x.checked = false));
      set("");
    });
    box.append(clear);
  }
  return box;
}

/** Teks soal Formulas (varian peserta) lengkap dengan kotak isian. */
function renderFormulas(q: Formulas, v: Variant, quiz: QuizMeta, saved: AnswerSheet, locked: boolean, onChange: () => void): HTMLElement {
  const cur = (saved.ans[q.id] && typeof saved.ans[q.id] === "object" && !Array.isArray(saved.ans[q.id])
    ? saved.ans[q.id]
    : {}) as FormulasAnswer;
  const { main, slots, tail } = layout(q, v);
  const wrap = h("div", { className: "formulas" });
  const mainEl = h("div", { className: "qtext" });
  mainEl.innerHTML = main.replace(/\{(#\w+)\}/g, (m, ph) => (slots.has(ph) ? `<div data-part="${slots.get(ph)}"></div>` : m));
  wrap.append(mainEl);

  const partEl = (i: number) => {
    const p = q.parts[i];
    const box = h("div", { className: "fpart" });
    const msg = h("div", { className: "fmsg" });
    const alg = algebraicVars(v.parts[i]);
    let html = partHtml(q, v, i);
    // {_0} atau kotak pilihan {_0:daftar:MC…}
    const has = (k: string) => html.includes(`{${k}}`) || html.includes(`{${k}:`);
    const missing: string[] = [];
    for (let b = 0; b < p.numBox; b++) if (!has(`_${b}`)) missing.push(`{_${b}}`);
    if (p.unit && !has("_u")) missing.push("{_u}");
    html += missing.length ? " " + missing.join(" ") : "";
    const choices = choiceBoxes(p.html);
    // Moodle sering membungkus kotak pilihan dengan <pre>; buang agar opsi tampil normal.
    html = html.replace(/<pre[^>]*>\s*(\{_\d+:[^}]*\})\s*<\/pre>/g, "$1");
    box.innerHTML = html.replace(/\{_(\d+|u)(?::[^}]*)?\}/g, (_m, k) => `<span data-box="${i}_${k}"></span>`);
    const store = (key: string, value: string) => {
      const a = { ...((saved.ans[q.id] as FormulasAnswer) ?? {}) };
      if (value.trim()) a[key] = value;
      else delete a[key];
      if (Object.keys(a).length) saved.ans[q.id] = a;
      else delete saved.ans[q.id];
      save(quiz.id, saved);
      onChange();
    };
    box.querySelectorAll<HTMLElement>("span[data-box]").forEach((slot) => {
      const key = slot.dataset.box!;
      const isUnit = key.endsWith("_u");
      const choice = isUnit ? undefined : choices.get(Number(key.split("_")[1]));
      if (choice) {
        slot.replaceWith(choiceEl(q, v, quiz.id, saved.peserta.nim, i, Number(key.split("_")[1]), choice, key, cur[key] ?? "", locked, (val) => store(key, val)));
        return;
      }
      const input = h("input", {
        type: "text",
        className: isUnit ? "fbox unit" : "fbox",
        value: cur[key] ?? "",
        disabled: locked,
        placeholder: isUnit ? "satuan" : BOX_HINT[p.answerType],
        autocomplete: "off",
        spellcheck: false,
      });
      input.setAttribute("aria-label", isUnit ? `satuan bagian ${i + 1}` : `jawaban bagian ${i + 1}`);
      const check = () => {
        const err = isUnit || !input.value.trim() ? null : validate(input.value, p.answerType, alg);
        input.classList.toggle("invalid", !!err);
        input.title = err ?? "";
        const errs = [...box.querySelectorAll<HTMLInputElement>("input.invalid")].map((x) => x.title);
        msg.textContent = errs.length ? `⚠ ${errs[0]}` : "";
      };
      input.addEventListener("input", () => {
        store(key, input.value);
        check();
      });
      slot.replaceWith(input);
      if (input.value) queueMicrotask(check);
    });
    const onlyChoices = choices.size >= p.numBox && !p.unit;
    const hint = h("div", { className: "fhint" },
      (onlyChoices ? "Pilih satu jawaban" : `Jenis jawaban: ${ANSWER_TYPES[p.answerType]}`) +
        (p.answerType === 1000 && alg.length ? ` (variabel: ${alg.join(", ")})` : "") +
        (p.mark !== 1 || q.parts.length > 1 ? ` · ${p.mark} poin` : ""));
    return h("div", { className: "fpartwrap", id: `${q.id}-p${i}` }, box, hint, msg);
  };
  mainEl.querySelectorAll<HTMLElement>("div[data-part]").forEach((d) => d.replaceWith(partEl(Number(d.dataset.part))));
  for (const i of tail) wrap.append(partEl(i));
  return wrap;
}

// ---------- tampilan tiap jenis soal ----------
function renderInput(q: Question, quiz: QuizMeta, saved: AnswerSheet, locked: boolean, onChange: () => void): HTMLElement {
  const set = (v: Answer) => {
    saved.ans[q.id] = v;
    save(quiz.id, saved);
    onChange();
  };
  const cur = saved.ans[q.id];

  switch (q.type) {
    case "multichoice": {
      const order = optionOrder(quiz.id, q.id, q.options.length, q.shuffle);
      const box = h("div", { className: "options" });
      order.forEach((orig, k) => {
        const checked = q.single ? cur === orig : Array.isArray(cur) && (cur as number[]).includes(orig);
        const input = h("input", { type: q.single ? "radio" : "checkbox", name: q.id, checked, disabled: locked });
        input.addEventListener("change", () => {
          if (q.single) set(orig);
          else {
            const s = new Set(Array.isArray(saved.ans[q.id]) ? (saved.ans[q.id] as number[]) : []);
            input.checked ? s.add(orig) : s.delete(orig);
            set([...s].sort());
          }
        });
        const label = h("label", { className: "option" }, input, h("b", {}, `${LETTERS[k]}. `));
        label.insertAdjacentHTML("beforeend", `<span>${q.options[orig]}</span>`);
        box.append(label);
      });
      if (q.single && !locked) {
        const clear = h("button", { className: "link", type: "button" }, "Kosongkan pilihan");
        clear.addEventListener("click", () => {
          delete saved.ans[q.id];
          save(quiz.id, saved);
          box.querySelectorAll("input").forEach((i) => (i.checked = false));
          onChange();
        });
        box.append(clear);
      }
      return box;
    }
    case "numerical":
    case "shortanswer": {
      const input = h("input", {
        type: "text",
        className: "short",
        value: typeof cur === "string" ? cur : "",
        disabled: locked,
        placeholder: q.type === "numerical" ? "contoh: 2, -0,5, 3/4" : "jawaban",
      });
      input.addEventListener("input", () => set(input.value));
      return input;
    }
    case "matching": {
      const ans = (Array.isArray(cur) ? [...cur] : []) as (number | null)[];
      const table = h("table", { className: "matching" });
      q.items.forEach((item, i) => {
        const sel = h("select", { disabled: locked }, h("option", { value: "" }, "Pilih…"));
        q.choices.forEach((c, j) => sel.append(h("option", { value: String(j), selected: ans[i] === j }, c)));
        sel.addEventListener("change", () => {
          ans[i] = sel.value === "" ? null : Number(sel.value);
          set(q.items.map((_, k) => ans[k] ?? null));
        });
        const td = h("td");
        td.innerHTML = item;
        table.append(h("tr", {}, h("td", { className: "num" }, `${i + 1})`), td, h("td", {}, sel)));
      });
      return table;
    }
    case "formulas":
      throw new Error("soal formulas dirender oleh renderFormulas");
    case "essay": {
      if (quiz.essayMode === "kertas")
        return h("div", { className: "paper-note" }, "✎ Kerjakan di kertas A4. Tulis nomor soal ini di lembar jawaban Anda.");
      const ta = h("textarea", {
        rows: Math.min(q.lines, 12),
        value: typeof cur === "string" ? cur : "",
        disabled: locked,
        placeholder: "Tulis jawaban. Gunakan $...$ untuk rumus, $$...$$ untuk rumus baris tersendiri.",
      });
      const preview = h("div", { className: "preview" });
      const update = () => {
        preview.innerHTML = escapeHtml(ta.value).replace(/\n/g, "<br>");
        renderMath(preview);
      };
      ta.addEventListener("input", () => {
        set(ta.value);
        update();
      });
      update();
      return h("div", { className: "essay" }, ta, h("div", { className: "preview-label" }, "Pratinjau:"), preview);
    }
  }
}

// ---------- halaman kuis ----------
async function showQuiz(id: string) {
  const quiz = await getJSON<Quiz>(`data/${id}.json`);
  await clockReady;
  const phase = phaseOf(quiz);
  const header = [h("p", {}, h("a", { href: "#/" }, "← Daftar ujian")), h("h1", {}, quiz.title)];
  const sched = scheduleText(quiz);

  // 1) Belum dibuka: hitung mundur, lalu muat ulang otomatis saat waktunya tiba.
  if (phase === "belum") {
    const cd = h("div", { className: "countdown" });
    app.replaceChildren(...header, h("p", { className: "sched" }, sched), h("p", {}, "Soal akan terbuka dalam:"), cd);
    tick(() => {
      const left = Date.parse(quiz.opensAt!) - now();
      cd.textContent = fmtDuration(left);
      if (left <= 0) showQuiz(id);
    });
    return;
  }

  // 2) Soal terenkripsi: minta sandi (diumumkan pengawas saat ujian dimulai).
  let questions = quiz.questions;
  if (!questions && quiz.encrypted) {
    const stored = localStorage.getItem(pwKey(id));
    if (stored) questions = await decryptJSON<Question[]>(quiz.encrypted, stored).catch(() => undefined);
    if (!questions) localStorage.removeItem(pwKey(id));
    if (!questions) {
      const pw = h("input", { type: "text", placeholder: "Sandi soal, mis. K7PM-2QDX-9WTR-HC4N", autocomplete: "off", spellcheck: false });
      const msg = h("p", { className: "error" });
      const go = h("button", {}, "Buka soal");
      const tryOpen = async () => {
        go.disabled = true;
        msg.textContent = "Memeriksa sandi…";
        try {
          const sandi = normalizePassword(pw.value);
          await decryptJSON(quiz.encrypted!, sandi);
          localStorage.setItem(pwKey(id), sandi);
          showQuiz(id);
        } catch {
          msg.textContent = "Sandi salah. Periksa kembali sandi dari pengawas.";
          go.disabled = false;
        }
      };
      go.addEventListener("click", tryOpen);
      pw.addEventListener("keydown", (e) => e.key === "Enter" && tryOpen());
      clearInterval(ticker);
      app.replaceChildren(
        ...header,
        h("p", { className: "sched" }, sched),
        h("p", {}, "Masukkan sandi soal yang diumumkan pengawas."),
        h("div", { className: "peserta" }, pw, go),
        msg,
      );
      return;
    }
  }
  questions ??= [];

  const locked = phase === "tutup";
  const saved = load(id);
  const hasFormulas = questions.some((q) => q.type === "formulas");
  const hasAuto = questions.some((q) => q.type !== "essay");
  const hasPaper = quiz.essayMode === "kertas" && questions.some((q) => q.type === "essay");

  // 3) Soal berparameter: angka soal bergantung pada nomor peserta, jadi nomor wajib diisi dulu.
  if (hasFormulas && !saved.peserta.nim) {
    clearInterval(ticker);
    const nama = h("input", { type: "text", value: saved.peserta.nama, placeholder: "Nama lengkap", autocomplete: "name" });
    const nim = h("input", { type: "text", placeholder: "Nomor peserta", autocomplete: "off", spellcheck: false });
    const msg = h("p", { className: "error" });
    const go = h("button", {}, "Mulai mengerjakan");
    const start = () => {
      const n = normNomor(nim.value);
      if (!nama.value.trim() || !n) {
        msg.textContent = "Isi nama dan nomor peserta.";
        return;
      }
      if (!confirm(`Nomor peserta Anda: ${n}\n\nAngka-angka soal dibuat khusus untuk nomor ini dan tidak dapat diganti setelah Anda mulai menjawab. Lanjutkan?`)) return;
      saved.peserta = { nama: nama.value.trim(), nim: n };
      save(id, saved);
      showQuiz(id);
    };
    go.addEventListener("click", start);
    nim.addEventListener("keydown", (e) => e.key === "Enter" && start());
    app.replaceChildren(
      ...header,
      h("p", { className: "sched" }, sched),
      h("p", {}, "Soal ujian ini dibuat khusus untuk tiap peserta. Isi nama dan nomor peserta ", h("b", {}, "dengan benar"), " sesuai kartu ujian."),
      h("div", { className: "peserta" }, nama, nim, go),
      msg,
    );
    return;
  }

  const resultEls = new Map<string, HTMLElement>();
  const summary = h("div", { className: "summary" });

  // Bilah waktu tersisa
  const bar = h("div", { className: "timebar" });
  if (quiz.closesAt)
    tick(() => {
      const left = Date.parse(quiz.closesAt!) - now();
      if (left <= 0) {
        bar.textContent = "Waktu ujian sudah habis.";
        bar.classList.add("over");
        if (!locked) showQuiz(id);
        return;
      }
      bar.textContent = `Sisa waktu: ${fmtDuration(left)}`;
      bar.classList.toggle("warn", left < 10 * 60_000);
    });
  else clearInterval(ticker);

  const answered = () => Object.keys(saved.ans).length > 0;
  const nama = h("input", { type: "text", value: saved.peserta.nama, placeholder: "Nama lengkap", disabled: locked });
  // Nomor peserta menentukan varian soal: dikunci begitu ada jawaban.
  const nim = h("input", { type: "text", value: saved.peserta.nim, placeholder: "Nomor peserta", disabled: locked || (hasFormulas && answered()) });
  nama.addEventListener("input", () => {
    saved.peserta.nama = nama.value.trim();
    save(id, saved);
  });
  nim.addEventListener("input", () => {
    saved.peserta.nim = normNomor(nim.value);
    save(id, saved);
  });
  nim.addEventListener("change", () => hasFormulas && showQuiz(id));
  const lockNomor = () => {
    if (hasFormulas) nim.disabled = true;
  };

  // Petunjuk
  const steps = h("ol");
  if (hasAuto) {
    steps.append(h("li", {}, "Pastikan nama dan nomor peserta di atas benar."));
    steps.append(h("li", {}, "Kerjakan soal di halaman ini. Jawaban tersimpan otomatis di perangkat ini (jangan ganti perangkat/browser)."));
    if (hasFormulas) steps.append(h("li", {}, "Angka pada soal berbeda untuk tiap peserta. Untuk soal isian rumus, gunakan * untuk kali, / untuk bagi, ^ untuk pangkat; desimal boleh 0.5 atau 0,5."));
    steps.append(h("li", {}, "Setelah selesai, tekan ", h("b", {}, "Buat kode jawaban"), ", lalu ", h("b", {}, "Salin kode"), " dan tempelkan ke Google Form."));
  }
  for (const p of quiz.petunjuk ?? []) steps.append(h("li", {}, p));
  if (hasPaper)
    steps.append(
      h("li", {}, "Kerjakan soal esai di kertas A4. Tulis nama, nomor peserta, dan nomor halaman di setiap lembar; tulis nomor soal pada setiap jawaban."),
      h("li", {}, "Pindai (scan) semua lembar jawaban esai menjadi ", h("b", {}, "satu file PDF"), " dan unggah ke Google Form."),
    );
  steps.append(
    h("li", {}, "Kirim ke ", quiz.formUrl ? h("a", { href: quiz.formUrl, target: "_blank", rel: "noopener" }, "Google Form") : "Google Form", " sebelum batas waktu."),
  );
  steps.append(h("li", {}, "Petunjuk lengkap: ", h("a", { href: "#/petunjuk" }, "Petunjuk Teknis Ujian"), "."));

  const body = h("div");
  let lastCat = "";
  questions.forEach((q, i) => {
    if (q.category && q.category !== lastCat) {
      body.append(h("h2", { className: "category" }, q.category));
      lastCat = q.category;
    }
    const result = h("div", { className: "result" });
    resultEls.set(q.id, result);
    const onChange = () => {
      result.textContent = "";
      lockNomor();
    };
    let content: HTMLElement[];
    if (q.type === "formulas") {
      try {
        const v = makeVariant(q, quiz.id, saved.peserta.nim, !!q.key);
        content = [renderFormulas(q, v, quiz, saved, locked, onChange)];
      } catch (e) {
        content = [h("p", { className: "error" }, `Soal ini gagal ditampilkan (${(e as Error).message}). Laporkan ke pengawas.`)];
      }
    } else {
      const text = h("div", { className: "qtext" });
      text.innerHTML = q.html;
      content = [text, renderInput(q, quiz, saved, locked, onChange)];
    }
    body.append(
      h(
        "section",
        { className: `question ${q.type}`, id: q.id },
        h("div", { className: "qhead" }, `Soal ${i + 1}`, h("span", {}, `${q.grade} poin`)),
        ...content,
        result,
      ),
    );
  });
  renderMath(body);

  const actions = h("div", { className: "actions" });
  if (quiz.mode === "latihan" && hasAuto) {
    const btn = h("button", { className: "secondary" }, "Periksa jawaban");
    btn.addEventListener("click", () => {
      let total = 0, max = 0;
      for (const q of questions!) {
        const el = resultEls.get(q.id)!;
        if (q.type === "formulas") {
          if (!q.key) continue;
          const r = gradeFormulas(q, quiz.id, saved.peserta.nim, saved.ans[q.id] as FormulasAnswer | undefined);
          total += r.fraction * q.grade;
          max += q.grade;
          el.className = `result ${r.fraction >= 1 ? "ok" : r.fraction > 0 ? "partial" : "wrong"}`;
          el.innerHTML =
            `Nilai: ${(r.fraction * q.grade).toFixed(2)} / ${q.grade}` +
            (r.parts.length > 1 || r.fraction < 1
              ? "<ul>" + r.parts.map((p, i) => `<li>Bagian ${i + 1}: ${escapeHtml(p.note)}${p.fraction < 1 ? ` — jawaban: <code>${escapeHtml(p.model)}</code>` : ""}</li>`).join("") + "</ul>"
              : "") +
            (q.feedback ? `<div>${q.feedback}</div>` : "");
          renderMath(el);
          continue;
        }
        const r = grade(q, saved.ans[q.id]);
        if (r === null) continue;
        total += r * q.grade;
        max += q.grade;
        el.className = `result ${r >= 1 ? "ok" : r > 0 ? "partial" : "wrong"}`;
        el.innerHTML = `Nilai: ${(r * q.grade).toFixed(2)} / ${q.grade}` + (q.feedback ? `<div>${q.feedback}</div>` : "");
        renderMath(el);
      }
      summary.textContent = `Skor otomatis: ${total.toFixed(2)} / ${max}`;
    });
    actions.append(btn);
  }

  // Kode jawaban (jalur utama) + unduh JSON (cadangan)
  const kodeBox = h("div", { className: "kode", hidden: true });
  if (hasAuto) {
    const make = h("button", {}, "Buat kode jawaban");
    make.addEventListener("click", async () => {
      if (!saved.peserta.nama || !saved.peserta.nim) {
        alert("Isi nama dan nomor peserta terlebih dahulu.");
        (saved.peserta.nama ? nim : nama).focus();
        return;
      }
      const empty = questions!.filter((q) => q.type !== "essay" && saved.ans[q.id] === undefined).length;
      if (empty && !confirm(`Masih ada ${empty} soal yang belum dijawab. Tetap buat kode jawaban?`)) return;
      make.disabled = true;
      try {
        const sub: Submission = {
          v: 1,
          kuis: id,
          versi: quiz.versi ?? "",
          nomor: saved.peserta.nim,
          nama: saved.peserta.nama,
          hashVarian: await hashVarian(questions!, quiz.id, saved.peserta.nim),
          waktu: new Date(now()).toISOString(),
          ans: saved.ans,
        };
        const code = await encodeSubmission(sub);
        const ta = h("textarea", { readOnly: true, rows: 4, value: code, className: "kode-teks" });
        ta.addEventListener("focus", () => ta.select());
        const copy = h("button", {}, "Salin kode");
        const status = h("span", { className: "kode-status" });
        copy.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(code);
          } catch {
            ta.select();
            document.execCommand("copy");
          }
          status.textContent = "✓ Kode tersalin. Tempelkan ke isian “Kode jawaban” di Google Form, lalu kirim.";
        });
        const dl = h("button", { className: "secondary" }, "Unduh jawaban (.json)");
        dl.addEventListener("click", () => {
          const blob = new Blob([JSON.stringify({ kode: code, ...sub }, null, 2)], { type: "application/json" });
          h("a", { href: URL.createObjectURL(blob), download: `jawaban-${id}-${saved.peserta.nim.replace(/[^\w-]+/g, "_")}.json` }).click();
          status.textContent = "✓ File diunduh. Unggah file ini ke Google Form bila kode gagal ditempel.";
        });
        kodeBox.hidden = false;
        kodeBox.replaceChildren(
          h("b", {}, "Kode jawaban Anda"),
          h("p", { className: "note" }, `Dibuat ${fmtTime(sub.waktu)}. Bila Anda mengubah jawaban, buat dan kirim kode yang baru (kiriman terakhir yang dinilai).`),
          ta,
          h("div", { className: "actions" }, copy, dl, ...(quiz.formUrl ? [h("a", { className: "button secondary", href: quiz.formUrl, target: "_blank", rel: "noopener" }, "Buka Google Form ↗")] : [])),
          status,
        );
        kodeBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } finally {
        make.disabled = false;
      }
    });
    actions.append(make);
  }
  if (quiz.formUrl)
    actions.append(h("a", { className: "button secondary", href: quiz.formUrl, target: "_blank", rel: "noopener" }, "Buka Google Form ↗"));

  app.replaceChildren(
    ...header,
    ...(quiz.pratinjau ? [h("p", { className: "pratinjau" }, "MODE PRATINJAU LOKAL — jadwal digeser, sandi: pratinjau")] : []),
    ...(quiz.closesAt ? [bar] : []),
    h("p", { className: "sched" }, sched),
    ...(locked
      ? [h("p", { className: "closed" }, "Ujian sudah ditutup. Jawaban tidak dapat diubah lagi, tetapi Anda masih dapat membuat kode jawaban.")]
      : []),
    ...(hasAuto ? [h("div", { className: "peserta" }, nama, nim)] : []),
    ...(hasFormulas ? [h("p", { className: "note" }, "Nomor peserta menentukan angka-angka soal dan dikunci setelah Anda mulai menjawab.")] : []),
    h("div", { className: "instructions" }, h("b", {}, "Petunjuk"), steps),
    body,
    actions,
    kodeBox,
    summary,
  );
}

// ---------- petunjuk teknis ----------
async function showPetunjuk() {
  const list = await getJSON<QuizMeta[]>("data/index.json");
  app.innerHTML = petunjukHTML(list);
}

// ---------- router ----------
async function route() {
  clearInterval(ticker);
  const m = location.hash.match(/^#\/kuis\/([\w-]+)/);
  try {
    if (m) await showQuiz(m[1]);
    else if (location.hash.startsWith("#/petunjuk")) await showPetunjuk();
    else await showHome();
    window.scrollTo(0, 0);
  } catch (e) {
    app.textContent = String(e);
  }
}
window.addEventListener("hashchange", route);
route();
