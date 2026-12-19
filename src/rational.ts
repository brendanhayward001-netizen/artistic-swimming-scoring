// Exact rational arithmetic on BigInt, so judge marks and DDs never pick up
// binary floating-point error. Rounding happens only where a rule set says so.

export class Q {
  readonly n: bigint;
  readonly d: bigint;

  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) throw new Error("division by zero");
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n < 0n ? -n : n, d);
    this.n = n / g;
    this.d = d / g;
  }

  /** Parse a decimal string such as "4.7", "-1.0" or "12". */
  static parse(s: string): Q {
    const m = /^\s*(-)?(\d+)(?:\.(\d+))?\s*$/.exec(s);
    if (!m) throw new Error(`not a decimal number: "${s}"`);
    const frac = m[3] ?? "";
    const n = BigInt(m[2] + frac) * (m[1] ? -1n : 1n);
    return new Q(n, 10n ** BigInt(frac.length));
  }

  static int(i: number | bigint): Q { return new Q(BigInt(i)); }

  add(o: Q): Q { return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o: Q): Q { return new Q(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o: Q): Q { return new Q(this.n * o.n, this.d * o.d); }
  div(o: Q): Q { return new Q(this.n * o.d, this.d * o.n); }
  cmp(o: Q): number { const x = this.n * o.d - o.n * this.d; return x < 0n ? -1 : x > 0n ? 1 : 0; }
  eq(o: Q): boolean { return this.cmp(o) === 0; }
  isZero(): boolean { return this.n === 0n; }

  /** Round to `places` decimals. Modes: half-up (away from zero), half-even, truncate. */
  round(places: number, mode: RoundingMode = "half-up"): Q {
    const scale = 10n ** BigInt(places);
    const num = this.n * scale;
    const neg = num < 0n;
    const a = neg ? -num : num;
    let q = a / this.d;
    const r = a % this.d;
    if (mode !== "truncate") {
      const twice = 2n * r;
      if (twice > this.d || (twice === this.d && (mode === "half-up" || q % 2n === 1n))) q += 1n;
    }
    return new Q(neg ? -q : q, scale);
  }

  /** Fixed-point string, e.g. toFixed(4) -> "45.7811". Rounds half-up. */
  toFixed(places: number, mode: RoundingMode = "half-up"): string {
    const r = this.round(places, mode);
    const scale = 10n ** BigInt(places);
    const scaled = (r.n * scale) / r.d;
    const neg = scaled < 0n;
    const a = neg ? -scaled : scaled;
    const s = a.toString().padStart(places + 1, "0");
    const out = places > 0 ? `${s.slice(0, -places)}.${s.slice(-places)}` : s;
    return neg ? `-${out}` : out;
  }

  toNumber(): number { return Number(this.n) / Number(this.d); }
  toString(): string { return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`; }
}

export type RoundingMode = "half-up" | "half-even" | "truncate";

function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b];
  return a === 0n ? 1n : a;
}

export const sum = (xs: Q[]): Q => xs.reduce((a, b) => a.add(b), Q.int(0));
