/** Our OPL2 model on cases worked out by hand from the manual's figures. Needs none of the user's files. */
import { describe, it, expect } from 'vitest';
import { Opl2, RATE, envelopeTime } from '../sound/opl2.ts';

/** channel 0: the carrier alone (modulator turned down), instant attack, held at full level */
function tone(o: { fnum?: number; block?: number; mult?: number; tl?: number; ar?: number; dr?: number; sl?: number; rr?: number; wave?: number; am?: boolean; bd?: number } = {}) {
  const c = new Opl2();
  c.write(1, 0x20);
  c.write(0x40, 0x3f);
  c.write(0x23, 0x20 | (o.mult ?? 1) | (o.am ? 0x80 : 0));
  c.write(0x43, o.tl ?? 0);
  c.write(0x63, (o.ar ?? 15) << 4 | (o.dr ?? 0));
  c.write(0x83, (o.sl ?? 0) << 4 | (o.rr ?? 15));
  c.write(0xe3, o.wave ?? 0);
  if (o.bd !== undefined) c.write(0xbd, o.bd);
  const fnum = o.fnum ?? 0x200, block = o.block ?? 4;
  c.write(0xa0, fnum & 0xff);
  const on = (v: boolean) => c.write(0xb0, (v ? 0x20 : 0) | block << 2 | fnum >> 8);
  on(true);
  return { chip: c, on };
}
const take = (c: Opl2, seconds: number) => Float32Array.from({ length: Math.round(seconds * RATE) }, () => c.sample());
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const hertz = (x: Float32Array) => { let n = 0; for (let i = 1; i < x.length; i++) if (x[i - 1]! < 0 && x[i]! >= 0) n++; return n * RATE / x.length; };
const db = (a: number, b: number) => 20 * Math.log10(a / b);

describe('OPL2 model', () => {
  it('a carrier sounds at fnum * clock/72 / 2^(20 - block) times its multiple', () => {
    // 0x200 * 49715.9 / 2^16 = 388.4 Hz
    expect(Math.abs(hertz(take(tone().chip, 1)) - 388.4)).toBeLessThan(1.5);
    expect(Math.abs(hertz(take(tone({ block: 3 }).chip, 1)) - 194.2)).toBeLessThan(1.5);
    expect(Math.abs(hertz(take(tone({ mult: 2 }).chip, 1)) - 776.8)).toBeLessThan(1.5);
  });
  it('total level takes 0.75 dB a step', () => {
    expect(db(peak(take(tone({ tl: 8 }).chip, 0.1)), peak(take(tone().chip, 0.1)))).toBeCloseTo(-6, 1);
  });
  it('the attack lasts as the table says', () => {
    // rate 4 (effective 16 plus key scaling 8 >> 2 = 2): 2.82624 s / 8 * 4/6
    const t = envelopeTime(4, 2, true);
    expect(t).toBeCloseTo(0.2355, 3);
    const { chip } = tone({ ar: 4 });
    const early = peak(take(chip, t * 0.25));     // 30 dB down on our curve at a quarter of the way
    take(chip, t * 0.77);
    expect(peak(take(chip, 0.05))).toBeCloseTo(0.25, 2);      // full level (the output is a quarter of an operator)
    expect(early).toBeLessThan(0.05);
  });
  it('the decay runs at 96 dB over the table time and stops at the sustain level', () => {
    const t = envelopeTime(6, 2, false);                  // 39.28064 s / 32 * 4/6
    expect(t).toBeCloseTo(0.818, 3);
    const { chip } = tone({ dr: 6, sl: 8 });              // 24 dB down, a quarter of the way through t
    take(chip, t / 8);
    expect(db(peak(take(chip, 0.005)), 0.25)).toBeCloseTo(-12.3, 0);
    take(chip, t / 4);
    expect(db(peak(take(chip, 0.02)), 0.25)).toBeCloseTo(-24, 1);
  });
  it('a released note falls silent', () => {
    const { chip, on } = tone({ rr: 8 });
    take(chip, 0.1);
    on(false);
    const t = envelopeTime(8, 2, false);                  // 39.28064 / 128 * 4/6 = 0.205 s for 96 dB
    expect(peak(take(chip, 0.01))).toBeGreaterThan(0.1);
    take(chip, t);
    expect(peak(take(chip, 0.1))).toBe(0);
  });
  it('rate 0 holds, and a key never pressed is silent', () => {
    expect(envelopeTime(0, 15, false)).toBe(Infinity);
    expect(peak(take(new Opl2(), 0.05))).toBe(0);
  });
  it('the four waveforms', () => {
    const [sine, half, abs, quarter] = [0, 1, 2, 3].map(wave => take(tone({ wave }).chip, 1));
    const mean = (x: Float32Array) => x.reduce((a, v) => a + v, 0) / x.length / 0.25;
    expect(mean(sine!)).toBeCloseTo(0, 2);
    expect(mean(half!)).toBeCloseTo(1 / Math.PI, 2);
    expect(mean(abs!)).toBeCloseTo(2 / Math.PI, 2);
    expect(mean(quarter!)).toBeCloseTo(0.3103, 3);            // 1/pi, less the sample at each peak: 128 samples a cycle
    expect(Math.min(...half!)).toBe(0);
    expect(quarter!.filter(v => v === 0).length / quarter!.length).toBeCloseTo(0.5, 1);
  });
  it('tremolo moves the level 3.7 times a second by up to its depth', () => {
    const x = take(tone({ am: true, bd: 0x80 }).chip, 1 / 3.7);
    const window = Math.round(RATE / 388.4) * 2;
    const peaks: number[] = [];
    for (let i = 0; i + window < x.length; i += window) peaks.push(peak(x.subarray(i, i + window)));
    expect(db(Math.max(...peaks), Math.min(...peaks))).toBeCloseTo(4.8, 0);
  });
  it('a modulator changes the carrier\'s wave, and so does feedback', () => {
    const plain = take(tone().chip, 0.05);
    const modulated = tone(), fed = tone();
    for (const c of [modulated, fed]) { c.chip.write(0x20, 0x21); c.chip.write(0x60, 0xf0); c.on(false); }
    modulated.chip.write(0x40, 0x10);
    fed.chip.write(0x40, 0x10); fed.chip.write(0xc0, 7 << 1);
    modulated.on(true); fed.on(true);
    const a = take(modulated.chip, 0.05), b = take(fed.chip, 0.05);
    const apart = (p: Float32Array, q: Float32Array) => p.reduce((s, v, i) => s + Math.abs(v - q[i]!), 0) / p.length;
    expect(apart(plain, a)).toBeGreaterThan(0.02);
    expect(apart(a, b)).toBeGreaterThan(0.02);
  });
});
