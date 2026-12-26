import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { newTim, timPass, type TimData, type TimHost } from '../tim';

const path = join(__dirname, '../rules_oracle/vectors/tim.json.gz');
interface Vec { code: number[]; start: number; answers: number[]; rolls: number[]; log: [string, number[]?][]; result: number; end: number; proc: number[] }

describe.skipIf(!existsSync(path))('Lands of Lore timed scripts against the program', () => {
  const vectors = JSON.parse(gunzipSync(readFileSync(path)).toString()) as Vec[];

  const run = (v: Vec, broken: Partial<{ skew: number; noRoll: boolean }> = {}) => {
    const d: TimData = { code: Uint16Array.from(v.code), text: new Uint8Array(0) };
    const t = newTim(d), answers = [...v.answers], rolls = [...v.rolls], log: [string, number[]?][] = [];
    let now = v.start;
    const host: TimHost = {
      now: () => now,
      update: () => { if (log.length > 2000) throw new Error('runaway'); log.push(['u']); now += 1 + (broken.skew ?? 0); },
      dialogue: () => { log.push(['d']); return (answers.length > 1 ? answers.shift() : answers[0])!; },
      stopSpeech: () => log.push(['stopSpeech', []]),
      random: () => { log.push(['r']); return broken.noRoll ? 0 : rolls.shift() ?? 0; },
      call: (name, a) => {
        // the program's loader gets the slot, the name's far pointer and three of the words
        if (name === 'open') log.push([name, [a[0]!, -1, a[2]!, a[3]!, a[5]!]]);
        else if (name === 'frame') log.push([name, [a[1]!]]);
        else if (name !== 'reset') log.push([name, a]);   // command 0 only clears memory in the program
      },
    };
    let passes = 0;
    try { while (!timPass(t, d, host) && passes++ < 3000); } catch { log.push(['runaway']); }
    return { log: JSON.stringify(log), result: t.choice, end: now, proc: [t.procFunc & 0xffff, t.procParam] };
  };
  const wanted = (v: Vec) => ({
    log: JSON.stringify(v.log.map(([n, a]) => (n === 'open' ? [n, [a![0], -1, a![2], a![3], a![4]]] : a ? [n, a] : [n]))),
    result: v.result, end: v.end, proc: v.proc,
  });

  it('calls, answer and clock', () => {
    expect(vectors.length).toBeGreaterThan(500);
    const bad = vectors.map((v, i) => [i, run(v), wanted(v)] as const).filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b));
    if (bad.length) {
      const [i, a, b] = bad[0]!;
      let k = 0;
      while (a.log[k] === b.log[k] && k < a.log.length) k++;
      console.log(bad.length, 'differ; first', i, { ...a, log: a.log.slice(Math.max(0, k - 150), k + 80) }, { ...b, log: b.log.slice(Math.max(0, k - 150), k + 80) });
    }
    expect(bad.length).toBe(0);
  });
  it('fails on a wrong rule', () => {
    expect(vectors.filter(v => run(v, { skew: 1 }).log === wanted(v).log).length).toBeLessThan(vectors.length / 10);
    const rolled = vectors.filter(v => v.rolls.some(r => r > 0x2000));
    // a roll only delays the loop, so only the scripts that go round again show it
    expect(rolled.filter(v => run(v, { noRoll: true }).log !== wanted(v).log).length).toBeGreaterThan(20);
  });
});
