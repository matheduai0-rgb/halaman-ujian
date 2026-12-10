// Bahasa variabel soal "Formulas" (qtype_formulas Moodle): tokenizer, parser, evaluator.
// Tanpa eval(); dipakai bersama oleh browser (menampilkan varian) dan penilai (scripts/nilai.ts),
// sehingga nilai varian dan penilaian selalu identik.
//
// Yang didukung (subset qtype_formulas):
//   angka, string "…", list [1,2,3], range [a:b] / [a:b:langkah] (batas atas TIDAK termasuk),
//   himpunan acak {1,2,5:9} (variabel acak / variabel aljabar),
//   + - * / % ** ^ (pangkat), == != < <= > >=, && || !, ?:, indeks a[i], a[i] = …,
//   [a, b] = [1, 2], for (i:[0:5]) { … }, komentar # …
//   fungsi: lihat FUNCS di bawah.

export class FormulasError extends Error {}

/** Himpunan nilai: hasil {…} yang belum dipilih (variabel aljabar). */
export interface SetVal {
  set: Value[];
}
export type Value = number | string | Value[] | SetVal;

const isSet = (v: Value): v is SetVal => typeof v === "object" && v !== null && !Array.isArray(v);
const isList = (v: Value): v is Value[] => Array.isArray(v);

// ---------------------------------------------------------------- tokenizer

type TokType = "num" | "str" | "id" | "op" | "eof";
interface Tok {
  t: TokType;
  v: string;
  pos: number;
}

const OPS = ["**", "==", "!=", "<=", ">=", "&&", "||", "+", "-", "*", "/", "%", "^", "<", ">", "!", "=", "?", ":", ",", ";", "(", ")", "[", "]", "{", "}", "π"];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "#") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: "num", v: num[0], pos: i });
      i += num[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\" && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new FormulasError(`string tidak ditutup pada posisi ${i}`);
      out.push({ t: "str", v: s, pos: i });
      i = j + 1;
      continue;
    }
    const id = /^[A-Za-z_]\w*/.exec(src.slice(i));
    if (id) {
      out.push({ t: "id", v: id[0], pos: i });
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new FormulasError(`karakter tak dikenal "${c}" pada posisi ${i}`);
    out.push(op === "π" ? { t: "id", v: "pi", pos: i } : { t: "op", v: op, pos: i });
    i += op.length;
  }
  out.push({ t: "eof", v: "", pos: src.length });
  return out;
}

// ---------------------------------------------------------------- AST

export type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "var"; name: string }
  | { k: "list"; items: Node[] }
  | { k: "set"; items: Node[] }
  | { k: "range"; from: Node; to: Node; step?: Node }
  | { k: "un"; op: string; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "tern"; c: Node; a: Node; b: Node }
  | { k: "idx"; a: Node; i: Node }
  | { k: "call"; f: string; args: Node[] }
  | { k: "assign"; target: Node; v: Node }
  | { k: "for"; v: string; over: Node; body: Node[] };

export interface ParseOptions {
  /** Perkalian implisit (2x, 2(x+1), (a)(b)) — untuk jawaban peserta. */
  implicitMul?: boolean;
}

class Parser {
  private p = 0;
  private toks: Tok[];
  private opt: ParseOptions;
  constructor(toks: Tok[], opt: ParseOptions = {}) {
    this.toks = toks;
    this.opt = opt;
  }
  atEnd() {
    return this.peek().t === "eof";
  }
  rest() {
    return this.peek().v;
  }

  private peek(o = 0) {
    return this.toks[this.p + o];
  }
  private next() {
    return this.toks[this.p++];
  }
  private isOp(v: string, o = 0) {
    const t = this.peek(o);
    return t.t === "op" && t.v === v;
  }
  private eat(v: string) {
    if (!this.isOp(v)) {
      const t = this.peek();
      throw new FormulasError(`diharapkan "${v}" tetapi ditemukan "${t.v || "akhir teks"}" (posisi ${t.pos})`);
    }
    return this.next();
  }

  program(): Node[] {
    const out: Node[] = [];
    while (this.peek().t !== "eof") {
      if (this.isOp(";")) {
        this.next();
        continue;
      }
      out.push(this.statement());
    }
    return out;
  }

  private block(): Node[] {
    if (!this.isOp("{")) return [this.statement()];
    this.eat("{");
    const out: Node[] = [];
    while (!this.isOp("}")) {
      if (this.peek().t === "eof") throw new FormulasError('blok "{" tidak ditutup');
      if (this.isOp(";")) {
        this.next();
        continue;
      }
      out.push(this.statement());
    }
    this.eat("}");
    return out;
  }

  private statement(): Node {
    const t = this.peek();
    if (t.t === "id" && t.v === "for" && this.isOp("(", 1)) {
      this.next();
      this.eat("(");
      const v = this.next();
      if (v.t !== "id") throw new FormulasError("for: nama variabel diharapkan");
      this.eat(":");
      const over = this.expr();
      this.eat(")");
      return { k: "for", v: v.v, over, body: this.block() };
    }
    const e = this.expr();
    if (this.isOp(";")) this.next();
    else if (!(this.peek().t === "eof" || this.isOp("}")))
      throw new FormulasError(`diharapkan ";" sebelum "${this.peek().v}" (posisi ${this.peek().pos})`);
    return e;
  }

  expr(): Node {
    const left = this.ternary();
    if (this.isOp("=")) {
      this.next();
      if (!(left.k === "var" || left.k === "idx" || (left.k === "list" && left.items.every((x) => x.k === "var"))))
        throw new FormulasError("sisi kiri \"=\" harus nama variabel");
      return { k: "assign", target: left, v: this.expr() };
    }
    return left;
  }

  private ternary(): Node {
    const c = this.binary(0);
    if (!this.isOp("?")) return c;
    this.next();
    const a = this.ternary();
    this.eat(":");
    const b = this.ternary();
    return { k: "tern", c, a, b };
  }

  private static LEVELS = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/", "%"]];

  private binary(level: number): Node {
    if (level >= Parser.LEVELS.length) return this.unary();
    let a = this.binary(level + 1);
    for (;;) {
      const t = this.peek();
      if (t.t === "op" && Parser.LEVELS[level].includes(t.v)) {
        this.next();
        a = { k: "bin", op: t.v, a, b: this.binary(level + 1) };
      } else if (level === Parser.LEVELS.length - 1 && this.opt.implicitMul && this.startsOperand()) {
        a = { k: "bin", op: "*", a, b: this.binary(level + 1) };
      } else return a;
    }
  }

  /** Untuk perkalian implisit: token berikutnya memulai operand baru? */
  private startsOperand() {
    const t = this.peek();
    return t.t === "num" || t.t === "id" || (t.t === "op" && t.v === "(");
  }

  private unary(): Node {
    if (this.isOp("-") || this.isOp("+") || this.isOp("!")) {
      const op = this.next().v;
      return { k: "un", op, a: this.unary() };
    }
    return this.power();
  }

  private power(): Node {
    const base = this.postfix();
    if (this.isOp("**") || this.isOp("^")) {
      this.next();
      return { k: "bin", op: "**", a: base, b: this.unary() }; // kanan-asosiatif, 2**-1 boleh
    }
    return base;
  }

  private postfix(): Node {
    let a = this.primary();
    for (;;) {
      if (this.isOp("[")) {
        this.next();
        const i = this.expr();
        this.eat("]");
        a = { k: "idx", a, i };
      } else return a;
    }
  }

  private items(close: string): Node[] {
    const out: Node[] = [];
    if (this.isOp(close)) return this.next(), out;
    for (;;) {
      const from = this.expr();
      if (this.isOp(":")) {
        this.next();
        const to = this.expr();
        let step: Node | undefined;
        if (this.isOp(":")) {
          this.next();
          step = this.expr();
        }
        out.push({ k: "range", from, to, step });
      } else out.push(from);
      if (this.isOp(",")) {
        this.next();
        continue;
      }
      this.eat(close);
      return out;
    }
  }

  private primary(): Node {
    const t = this.next();
    if (t.t === "num") return { k: "num", v: Number(t.v) };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "id") {
      // pada jawaban peserta (perkalian implisit) "x(x+1)" berarti x*(x+1) kecuali x nama fungsi
      if (this.isOp("(") && !(this.opt.implicitMul && !(t.v in FUNCS))) {
        this.next();
        const args: Node[] = [];
        if (!this.isOp(")"))
          for (;;) {
            args.push(this.expr());
            if (this.isOp(",")) {
              this.next();
              continue;
            }
            break;
          }
        this.eat(")");
        return { k: "call", f: t.v, args };
      }
      return { k: "var", name: t.v };
    }
    if (t.t === "op" && t.v === "(") {
      const e = this.expr();
      this.eat(")");
      return e;
    }
    if (t.t === "op" && t.v === "[") return { k: "list", items: this.items("]") };
    if (t.t === "op" && t.v === "{") return { k: "set", items: this.items("}") };
    throw new FormulasError(t.t === "eof" ? "ekspresi tidak lengkap" : `"${t.v}" tidak terduga (posisi ${t.pos})`);
  }
}

export function parseProgram(src: string): Node[] {
  return new Parser(tokenize(src)).program();
}

export function parseExpr(src: string, opt: ParseOptions = {}): Node {
  const p = new Parser(tokenize(src), opt);
  const e = p.expr();
  if (!p.atEnd()) throw new FormulasError(`sisa teks tidak terduga: "${p.rest()}"`);
  return e;
}

// ---------------------------------------------------------------- RNG terseed

/** Hash string → seed 32-bit (xmur3). */
export function hashSeed(s: string): number {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) (h = Math.imul(h ^ s.charCodeAt(i), 3432918353)), (h = (h << 13) | (h >>> 19));
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** mulberry32: bilangan acak [0,1) yang sama di semua mesin. */
export function makeRng(seed: string): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- evaluator

export interface Scope {
  vars: Map<string, Value>;
  /** "random": {…} langsung dipilih acak; "global": {…} disimpan sebagai himpunan (variabel aljabar). */
  mode: "random" | "global";
  rng: () => number;
}

export const newScope = (rng: () => number, mode: Scope["mode"] = "global", vars?: Map<string, Value>): Scope => ({
  vars: new Map(vars),
  mode,
  rng,
});

const num = (v: Value, what = "operand"): number => {
  if (typeof v === "number") return v;
  throw new FormulasError(`${what} harus bilangan, bukan ${describe(v)}`);
};
const list = (v: Value, what = "argumen"): Value[] => {
  if (isList(v)) return v;
  throw new FormulasError(`${what} harus list, bukan ${describe(v)}`);
};
function describe(v: Value): string {
  if (typeof v === "number") return "bilangan";
  if (typeof v === "string") return "string";
  if (isList(v)) return "list";
  return "himpunan {…} (variabel aljabar)";
}

function rangeValues(from: number, to: number, step = 1): number[] {
  if (step === 0) throw new FormulasError("langkah range tidak boleh 0");
  const n = Math.ceil((to - from) / step - 1e-9);
  if (n > 100000) throw new FormulasError("range terlalu besar");
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(roundFloat(from + i * step));
  return out;
}
/** Buang galat pembulatan biner (0.1+0.2 → 0.3) pada hasil range. */
const roundFloat = (x: number) => Number(x.toPrecision(14));

function evalItems(items: Node[], s: Scope): Value[] {
  const out: Value[] = [];
  for (const it of items) {
    if (it.k === "range")
      out.push(...rangeValues(num(ev(it.from, s)), num(ev(it.to, s)), it.step ? num(ev(it.step, s)) : 1));
    else out.push(ev(it, s));
  }
  return out;
}

const truthy = (v: Value) => (typeof v === "number" ? v !== 0 && !Number.isNaN(v) : typeof v === "string" ? v !== "" : true);

function index(a: Value, i: Value): Value {
  const k = Math.floor(num(i, "indeks"));
  if (typeof a === "string") {
    if (k < 0 || k >= a.length) throw new FormulasError(`indeks ${k} di luar string`);
    return a[k];
  }
  const l = list(a, "yang diindeks");
  if (k < 0 || k >= l.length) throw new FormulasError(`indeks ${k} di luar list (panjang ${l.length})`);
  return l[k];
}

function binop(op: string, a: Value, b: Value): Value {
  if (isSet(a) || isSet(b)) throw new FormulasError("variabel aljabar {…} hanya boleh dipakai di jawaban aljabar");
  if (op === "+" && (typeof a === "string" || typeof b === "string")) return String(fmtValue(a)) + String(fmtValue(b));
  if (op === "==" || op === "!=") {
    const eq = JSON.stringify(a) === JSON.stringify(b);
    return (op === "==") === eq ? 1 : 0;
  }
  const x = num(a), y = num(b);
  switch (op) {
    case "+": return x + y;
    case "-": return x - y;
    case "*": return x * y;
    case "/":
      if (y === 0) throw new FormulasError("pembagian dengan nol");
      return x / y;
    case "%":
      if (y === 0) throw new FormulasError("modulo dengan nol");
      return x % y;
    case "**": return Math.pow(x, y);
    case "<": return x < y ? 1 : 0;
    case "<=": return x <= y ? 1 : 0;
    case ">": return x > y ? 1 : 0;
    case ">=": return x >= y ? 1 : 0;
  }
  throw new FormulasError(`operator ${op} tak dikenal`);
}

export function ev(n: Node, s: Scope): Value {
  switch (n.k) {
    case "num": return n.v;
    case "str": return n.v;
    case "var": {
      if (s.vars.has(n.name)) return s.vars.get(n.name)!;
      if (n.name === "pi") return Math.PI;
      throw new FormulasError(`variabel "${n.name}" belum didefinisikan`);
    }
    case "list": return evalItems(n.items, s);
    case "set": {
      const items = evalItems(n.items, s);
      if (!items.length) throw new FormulasError("himpunan {…} kosong");
      return s.mode === "random" ? items[Math.floor(s.rng() * items.length)] : { set: items };
    }
    case "range": throw new FormulasError("range a:b hanya boleh di dalam [ ] atau { }");
    case "un": {
      const v = ev(n.a, s);
      if (n.op === "!") return truthy(v) ? 0 : 1;
      const x = num(v);
      return n.op === "-" ? -x : x;
    }
    case "bin": {
      if (n.op === "&&") return truthy(ev(n.a, s)) && truthy(ev(n.b, s)) ? 1 : 0;
      if (n.op === "||") return truthy(ev(n.a, s)) || truthy(ev(n.b, s)) ? 1 : 0;
      return binop(n.op, ev(n.a, s), ev(n.b, s));
    }
    case "tern": return truthy(ev(n.c, s)) ? ev(n.a, s) : ev(n.b, s);
    case "idx": return index(ev(n.a, s), ev(n.i, s));
    case "call": {
      const f = FUNCS[n.f];
      if (!f) throw new FormulasError(`fungsi "${n.f}" tidak dikenal`);
      return f(n.args.map((a) => ev(a, s)), s);
    }
    case "assign": {
      const v = ev(n.v, s);
      assign(n.target, v, s);
      return v;
    }
    case "for": {
      const over = ev(n.over, s);
      for (const x of list(over, "for")) {
        s.vars.set(n.v, x);
        for (const st of n.body) ev(st, s);
      }
      return 0;
    }
  }
}

function assign(t: Node, v: Value, s: Scope) {
  if (t.k === "var") {
    if (RESERVED.has(t.name)) throw new FormulasError(`"${t.name}" adalah nama yang dicadangkan`);
    s.vars.set(t.name, v);
  } else if (t.k === "list") {
    const l = list(v, "nilai untuk [a, b, …] =");
    if (l.length !== t.items.length) throw new FormulasError("jumlah nilai tidak sama dengan jumlah variabel");
    t.items.forEach((it, i) => assign(it, l[i], s));
  } else if (t.k === "idx") {
    // a[i] = v  (juga a[i][j] = v)
    const path: Node[] = [];
    let base: Node = t;
    while (base.k === "idx") path.unshift(base.i), (base = base.a);
    if (base.k !== "var") throw new FormulasError("sisi kiri \"=\" harus nama variabel");
    const root = s.vars.get(base.name);
    if (root === undefined) throw new FormulasError(`variabel "${base.name}" belum didefinisikan`);
    const copy = structuredClone(root) as Value;
    let cur: Value = copy;
    for (let i = 0; i < path.length; i++) {
      const k = Math.floor(num(ev(path[i], s), "indeks"));
      const l = list(cur, "yang diindeks");
      if (k < 0 || k >= l.length) throw new FormulasError(`indeks ${k} di luar list`);
      if (i === path.length - 1) l[k] = v;
      else cur = l[k];
    }
    s.vars.set(base.name, copy);
  }
}

/** Jalankan program (varsrandom/varsglobal/vars1/vars2). */
export function run(src: string, s: Scope): Scope {
  for (const st of parseProgram(src)) ev(st, s);
  return s;
}

export function evalExpr(src: string, s: Scope): Value {
  return ev(parseExpr(src), s);
}

// ---------------------------------------------------------------- fungsi bawaan

type Fn = (a: Value[], s: Scope) => Value;

const arity = (name: string, a: Value[], min: number, max = min) => {
  if (a.length < min || a.length > max)
    throw new FormulasError(`${name}() perlu ${min === max ? min : `${min}–${max}`} argumen, diberi ${a.length}`);
};
const m1 = (name: string, f: (x: number) => number): Fn => (a) => {
  arity(name, a, 1);
  const r = f(num(a[0], `argumen ${name}()`));
  if (Number.isNaN(r)) throw new FormulasError(`${name}(${fmtValue(a[0])}) tidak terdefinisi`);
  return r;
};
const intArg = (v: Value, what: string) => {
  const x = num(v, what);
  if (!Number.isInteger(x)) throw new FormulasError(`${what} harus bilangan bulat`);
  return x;
};
function fact(n: number): number {
  if (n < 0) throw new FormulasError("fact() untuk bilangan negatif");
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function ncr(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  k = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}
const gcd2 = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};
/** Pembulatan "half away from zero" (seperti PHP/Moodle), bukan banker's rounding. */
export function roundHalfAway(x: number, p = 0): number {
  const f = Math.pow(10, p);
  const y = Math.abs(x) * f;
  const r = Math.round(Number(y.toPrecision(15)));
  return (Math.sign(x) * r) / f;
}
function erf(x: number): number {
  // Abramowitz–Stegun 7.1.26 (galat < 1.5e-7)
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return Math.sign(x) * y;
}
const flat = (a: Value[]): Value[] => (a.length === 1 && isList(a[0]) ? a[0] : a);

const BINOPS: Record<string, string> = { "+": "+", "-": "-", "*": "*", "/": "/", "%": "%", "**": "**", "^": "**", "==": "==", "!=": "!=", "<": "<", ">": ">", "<=": "<=", ">=": ">=" };

export const FUNCS: Record<string, Fn> = {
  abs: m1("abs", Math.abs),
  sqrt: m1("sqrt", (x) => (x < 0 ? NaN : Math.sqrt(x))),
  exp: m1("exp", Math.exp),
  expm1: m1("expm1", Math.expm1),
  ln: m1("ln", (x) => (x <= 0 ? NaN : Math.log(x))),
  log: (a) => {
    arity("log", a, 1, 2);
    const x = num(a[0]);
    if (x <= 0) throw new FormulasError("log() untuk bilangan ≤ 0");
    return a.length === 2 ? Math.log(x) / Math.log(num(a[1])) : Math.log(x);
  },
  log10: m1("log10", (x) => (x <= 0 ? NaN : Math.log10(x))),
  lg: m1("lg", (x) => (x <= 0 ? NaN : Math.log10(x))),
  lb: m1("lb", (x) => (x <= 0 ? NaN : Math.log2(x))),
  log1p: m1("log1p", Math.log1p),
  sin: m1("sin", Math.sin),
  cos: m1("cos", Math.cos),
  tan: m1("tan", Math.tan),
  asin: m1("asin", Math.asin),
  acos: m1("acos", Math.acos),
  atan: m1("atan", Math.atan),
  sinh: m1("sinh", Math.sinh),
  cosh: m1("cosh", Math.cosh),
  tanh: m1("tanh", Math.tanh),
  asinh: m1("asinh", Math.asinh),
  acosh: m1("acosh", Math.acosh),
  atanh: m1("atanh", Math.atanh),
  sec: m1("sec", (x) => 1 / Math.cos(x)),
  csc: m1("csc", (x) => 1 / Math.sin(x)),
  cot: m1("cot", (x) => 1 / Math.tan(x)),
  atan2: (a) => (arity("atan2", a, 2), Math.atan2(num(a[0]), num(a[1]))),
  deg2rad: m1("deg2rad", (x) => (x * Math.PI) / 180),
  rad2deg: m1("rad2deg", (x) => (x * 180) / Math.PI),
  floor: m1("floor", Math.floor),
  ceil: m1("ceil", Math.ceil),
  round: (a) => (arity("round", a, 1, 2), roundHalfAway(num(a[0]), a[1] === undefined ? 0 : intArg(a[1], "presisi round()"))),
  sigfig: (a) => {
    arity("sigfig", a, 2);
    const x = num(a[0]);
    return x === 0 ? 0 : Number(x.toPrecision(intArg(a[1], "angka penting")));
  },
  fmod: (a) => (arity("fmod", a, 2), num(a[0]) % num(a[1])),
  pow: (a) => (arity("pow", a, 2), Math.pow(num(a[0]), num(a[1]))),
  pi: (a) => (arity("pi", a, 0), Math.PI),
  sign: m1("sign", Math.sign),
  min: (a) => {
    const l = flat(a).map((v) => num(v));
    if (!l.length) throw new FormulasError("min() tanpa argumen");
    return Math.min(...l);
  },
  max: (a) => {
    const l = flat(a).map((v) => num(v));
    if (!l.length) throw new FormulasError("max() tanpa argumen");
    return Math.max(...l);
  },
  fact: (a) => (arity("fact", a, 1), fact(intArg(a[0], "argumen fact()"))),
  ncr: (a) => (arity("ncr", a, 2), ncr(intArg(a[0], "n"), intArg(a[1], "r"))),
  npr: (a) => {
    arity("npr", a, 2);
    const n = intArg(a[0], "n"), r = intArg(a[1], "r");
    return r < 0 || r > n ? 0 : ncr(n, r) * fact(r);
  },
  gcd: (a) => (arity("gcd", a, 2), gcd2(intArg(a[0], "a"), intArg(a[1], "b"))),
  lcm: (a) => {
    arity("lcm", a, 2);
    const x = intArg(a[0], "a"), y = intArg(a[1], "b");
    return x === 0 || y === 0 ? 0 : Math.abs(x * y) / gcd2(x, y);
  },
  modpow: (a) => {
    arity("modpow", a, 3);
    let b = BigInt(intArg(a[0], "a")), e = BigInt(intArg(a[1], "b"));
    const m = BigInt(intArg(a[2], "m"));
    let r = 1n;
    b %= m;
    while (e > 0n) {
      if (e & 1n) r = (r * b) % m;
      b = (b * b) % m;
      e >>= 1n;
    }
    return Number(r);
  },
  normcdf: (a) => {
    arity("normcdf", a, 3);
    const z = (num(a[0]) - num(a[1])) / num(a[2]);
    return 0.5 * (1 + erf(z / Math.SQRT2));
  },
  normpdf: (a) => {
    arity("normpdf", a, 3);
    const mu = num(a[1]), sd = num(a[2]);
    return Math.exp(-((num(a[0]) - mu) ** 2) / (2 * sd * sd)) / (sd * Math.sqrt(2 * Math.PI));
  },
  binomialpdf: (a) => {
    arity("binomialpdf", a, 3);
    const n = intArg(a[0], "n"), p = num(a[1]), x = intArg(a[2], "x");
    return ncr(n, x) * p ** x * (1 - p) ** (n - x);
  },
  binomialcdf: (a) => {
    arity("binomialcdf", a, 3);
    const n = intArg(a[0], "n"), p = num(a[1]), x = intArg(a[2], "x");
    let s = 0;
    for (let i = 0; i <= x; i++) s += ncr(n, i) * p ** i * (1 - p) ** (n - i);
    return s;
  },
  // ---- list & string
  len: (a) => {
    arity("len", a, 1);
    return typeof a[0] === "string" ? a[0].length : list(a[0]).length;
  },
  count: (a) => (arity("count", a, 1), list(a[0]).length),
  fill: (a) => {
    arity("fill", a, 2);
    const n = intArg(a[0], "panjang fill()");
    if (n < 0 || n > 100000) throw new FormulasError("panjang fill() tidak valid");
    return Array.from({ length: n }, () => structuredClone(a[1]) as Value);
  },
  sum: (a) => (arity("sum", a, 1), list(a[0]).reduce<number>((s, v) => s + num(v), 0)),
  concat: (a) => a.flatMap((v) => list(v)),
  join: (a) => {
    if (a.length < 1) throw new FormulasError("join() perlu pemisah");
    const sep = String(a[0]);
    return flat(a.slice(1)).map(fmtValue).join(sep);
  },
  str: (a) => (arity("str", a, 1), fmtValue(a[0])),
  sort: (a) => {
    arity("sort", a, 1, 2);
    const l = list(a[0]);
    const key = a[1] === undefined ? l : list(a[1]);
    if (key.length !== l.length) throw new FormulasError("sort(): panjang list kunci berbeda");
    const idx = l.map((_, i) => i);
    const cmp = (x: Value, y: Value) =>
      typeof x === "number" && typeof y === "number" ? x - y : String(fmtValue(x)).localeCompare(String(fmtValue(y)));
    idx.sort((i, j) => cmp(key[i], key[j]) || i - j);
    return idx.map((i) => l[i]);
  },
  inv: (a) => {
    arity("inv", a, 1);
    const l = list(a[0]).map((v) => intArg(v, "elemen inv()"));
    const out: number[] = Array(l.length);
    l.forEach((v, i) => (out[v] = i));
    return out;
  },
  pick: (a) => {
    if (a.length < 2) throw new FormulasError("pick() perlu indeks dan pilihan");
    const choices = a.length === 2 && isList(a[1]) ? a[1] : a.slice(1);
    let i = Math.floor(num(a[0], "indeks pick()"));
    if (i < 0 || i >= choices.length) i = 0; // perilaku qtype_formulas
    return choices[i];
  },
  map: (a, s) => {
    if (a.length < 2 || a.length > 3) throw new FormulasError("map() perlu 2–3 argumen");
    const op = String(a[0]);
    if (a.length === 3) {
      const x = a[1], y = a[2];
      const lx = isList(x) ? x : null, ly = isList(y) ? y : null;
      const n = (lx ?? ly)?.length;
      if (n === undefined) throw new FormulasError("map(): salah satu argumen harus list");
      if (lx && ly && lx.length !== ly.length) throw new FormulasError("map(): panjang list berbeda");
      const bop = BINOPS[op];
      const f = FUNCS[op];
      return Array.from({ length: n }, (_, i) => {
        const p = lx ? lx[i] : x, q = ly ? ly[i] : y;
        if (bop) return binop(bop, p, q);
        if (f) return f([p, q], s);
        throw new FormulasError(`map(): "${op}" bukan operator/fungsi`);
      });
    }
    const l = list(a[1]);
    if (op === "-") return l.map((v) => -num(v));
    const f = FUNCS[op];
    if (!f) throw new FormulasError(`map(): "${op}" bukan fungsi`);
    return l.map((v) => f([v], s));
  },
  shuffle: (a, s) => {
    arity("shuffle", a, 1);
    const l = [...list(a[0])];
    for (let i = l.length - 1; i > 0; i--) {
      const j = Math.floor(s.rng() * (i + 1));
      [l[i], l[j]] = [l[j], l[i]];
    }
    return l;
  },
  diff: (a) => {
    // diff(A, B): selisih elemen-per-elemen (untuk aljabar dipakai lewat _diff)
    arity("diff", a, 2, 3);
    const x = list(a[0]), y = list(a[1]);
    if (x.length !== y.length) throw new FormulasError("diff(): panjang list berbeda");
    return x.map((v, i) => Math.abs(num(v) - num(y[i])));
  },
};

const RESERVED = new Set([...Object.keys(FUNCS), "for"]);

// ---------------------------------------------------------------- tampilan nilai

/** Format bilangan untuk ditampilkan di soal (maks. 12 angka penting, tanpa ekor 0.30000000000000004). */
export function fmtNumber(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  if (Number.isInteger(x) && Math.abs(x) < 1e15) return String(x);
  const s = String(Number(x.toPrecision(12)));
  return s.includes("e") ? s.replace(/e\+?/, "e") : s;
}

export function fmtValue(v: Value): string {
  if (typeof v === "number") return fmtNumber(v);
  if (typeof v === "string") return v;
  if (isList(v)) return "[" + v.map((x) => (typeof x === "string" ? JSON.stringify(x) : fmtValue(x))).join(", ") + "]";
  return "{" + v.set.map(fmtValue).join(", ") + "}";
}

// ---------------------------------------------------------------- analisis (untuk keamanan & pemangkasan)

/** Nama variabel yang dibaca dan ditulis oleh sebuah pernyataan. */
export function varsOf(n: Node): { reads: Set<string>; writes: Set<string> } {
  const reads = new Set<string>(), writes = new Set<string>();
  const walk = (x: Node, target = false): void => {
    switch (x.k) {
      case "var":
        (target ? writes : reads).add(x.name);
        return;
      case "list":
      case "set":
        return x.items.forEach((i) => walk(i, target));
      case "range":
        walk(x.from), walk(x.to), x.step && walk(x.step);
        return;
      case "un":
        return walk(x.a);
      case "bin":
        walk(x.a), walk(x.b);
        return;
      case "tern":
        walk(x.c), walk(x.a), walk(x.b);
        return;
      case "idx":
        if (target) {
          let b: Node = x;
          while (b.k === "idx") walk(b.i), (b = b.a);
          if (b.k === "var") writes.add(b.name), reads.add(b.name);
        } else walk(x.a), walk(x.i);
        return;
      case "call":
        return x.args.forEach((a) => walk(a));
      case "assign":
        walk(x.v), walk(x.target, true);
        return;
      case "for":
        walk(x.over);
        writes.add(x.v);
        x.body.forEach((b) => walk(b));
        return;
      default:
        return;
    }
  };
  walk(n);
  return { reads, writes };
}

/**
 * Pangkas program: hanya pernyataan yang (langsung/tak langsung) diperlukan untuk
 * menghasilkan variabel `needed`. Dipakai agar variabel global yang menghitung kunci
 * jawaban tidak ikut dikirim ke browser.
 */
export function pruneProgram(src: string, needed: Set<string>): { src: string; needed: Set<string> } {
  if (!src.trim()) return { src: "", needed };
  const stmts = parseProgram(src);
  const info = stmts.map(varsOf);
  const need = new Set(needed);
  const keep = new Array(stmts.length).fill(false);
  for (let i = stmts.length - 1; i >= 0; i--) {
    if ([...info[i].writes].some((w) => need.has(w))) {
      keep[i] = true;
      info[i].reads.forEach((r) => need.add(r));
    }
  }
  const parts = splitStatements(src);
  if (parts.length !== stmts.length) {
    // pemisahan teks gagal (mis. ada ";" di dalam string): kirim apa adanya
    return { src, needed: need };
  }
  return { src: parts.filter((_, i) => keep[i]).join("\n"), needed: need };
}

/** Pecah teks program menjadi teks per pernyataan tingkat atas (mengikuti parser). */
export function splitStatements(src: string): string[] {
  const toks = tokenize(src);
  const out: string[] = [];
  let depth = 0, start = -1;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t === "eof") break;
    if (start < 0) {
      if (t.t === "op" && t.v === ";") continue;
      start = t.pos;
    }
    if (t.t === "op" && (t.v === "(" || t.v === "[" || t.v === "{")) depth++;
    if (t.t === "op" && (t.v === ")" || t.v === "]" || t.v === "}")) {
      depth--;
      // akhir blok for (…) { … }
      if (depth === 0 && t.v === "}" && src.slice(start).startsWith("for")) {
        const nx = toks[i + 1];
        if (!(nx.t === "op" && (nx.v === ";" || nx.v === "[" || nx.v === "("))) {
          out.push(src.slice(start, t.pos + 1).trim());
          start = -1;
          continue;
        }
      }
    }
    if (depth === 0 && t.t === "op" && t.v === ";") {
      out.push(src.slice(start, t.pos + 1).trim());
      start = -1;
    }
  }
  if (start >= 0) {
    const rest = src.slice(start).trim();
    if (rest) out.push(rest.endsWith(";") ? rest : rest + ";");
  }
  return out;
}

export { isSet, isList };
