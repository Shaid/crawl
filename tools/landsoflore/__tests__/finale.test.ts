import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ANSWERED, finale, type FinaleData, type FinaleEnv, type Req } from '../finale';
import { readPak } from '../pak';
import { packedString } from '../text';
import { readFinaleData } from '../finale-data';

const root = join(__dirname, '../../..');
const path = join(__dirname, '../rules_oracle/vectors/finale.json.gz');
/** the files `npm run lol:extract` takes out of the user's disc image */
const program = join(root, 'build/cache/landsoflore/iso/DATA/ENG');
type Entry = [string, unknown[], number?];
interface Made {
  champion: number; difficulty: number; digital: boolean; start: number; heights: { intro: number; credits: number };
  data: FinaleData; existing: string[]; script: string; credits: string; strings: string[]; trace: Entry[];
  /** the case ran on past the harness's limit: only its first requests are compared */
  cut: boolean;
}
interface User { champion: number; difficulty: number; digital: boolean; entries: number; digest: string }

const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
/** the port's request as the harness writes it */
const entry = (r: Req): [string, unknown[]] => [r[0], r.slice(1).map(a => (Array.isArray(a) ? a.map(x => x & 0xffff) : typeof a === 'number' ? a & 0xffff : a))];
/** file names compare in capitals, as the files are found; fixed words stay as they are */
const NAMED = new Set(['font', 'load', 'loadPalette', 'resident', 'unresident', 'readTable', 'shapes', 'picture', 'openAnim', 'loadSample', 'loadScore', 'loadSounds', 'drawFigure']);
const capital = (op: string, args: unknown[]) => (NAMED.has(op) ? args.map((a, i) => (typeof a === 'string' && !(op === 'picture' && i === 3) ? a.toUpperCase() : a)) : args);

describe.skipIf(!existsSync(path))('Lands of Lore closing program against the program', () => {
  const vectors = () => JSON.parse(gunzipSync(readFileSync(path)).toString()) as { made: Made[]; user: User[] };

  /** replays a made-up case; the index of the first request that differs, or -1 */
  const replay = (v: Made, broken: Partial<{ slow: boolean; step: boolean; champion: boolean; subtitles: boolean }> = {}) => {
    let fontHeight = 0;
    const env: FinaleEnv = {
      champion: broken.champion ? (v.champion + 1) % 4 : v.champion, difficulty: v.difficulty,
      digital: broken.subtitles ? !v.digital : v.digital, now: v.start, data: v.data,
      exists: n => v.existing.includes(n.toUpperCase()),
      script: () => hex(v.script), text: () => hex(v.credits), string: i => hex(v.strings[i % 8]!),
      fontHeight: () => fontHeight,
    };
    const run = finale(env);
    let answer = 0;
    for (let i = 0; ; i++) {
      const r = run.next(answer);
      if (v.cut && i === v.trace.length) return -1;
      if (r.done) return i === v.trace.length ? -1 : i;
      const [op, args] = entry(r.value), want = v.trace[i];
      if (!want || op !== want[0] || JSON.stringify(capital(op, args)) !== JSON.stringify(capital(want[0], want[1]))) return i;
      if (op === 'setFont') fontHeight = v.heights[args[0] as 'intro' | 'credits'];
      if (broken.slow && op === 'tick') env.now++;
      if (broken.step && op === 'vsync') env.now += 9;
      answer = ANSWERED.has(op) ? want[2]! : 0;
    }
  };

  it('made-up files: the same requests', () => {
    const { made } = vectors();
    expect(made.length).toBeGreaterThan(50);
    const bad = made.map((v, i) => [i, replay(v)] as const).filter(([, at]) => at >= 0);
    if (bad.length) {
      const [i, at] = bad[0]!;
      console.log(bad.length, 'differ; first: case', i, 'request', at, JSON.stringify(made[i]!.trace.slice(Math.max(0, at - 6), at + 3)));
    }
    console.log('made-up cases', made.length, 'requests', made.reduce((n, v) => n + v.trace.length, 0));
    expect(bad.length).toBe(0);
  }, 120000);

  it('fails on a wrong rule', () => {
    const { made } = vectors();
    const count = (b: Parameters<typeof replay>[1]) => made.filter(v => replay(v, b) >= 0).length;
    const c = { champion: count({ champion: true }), subtitles: count({ subtitles: true }), slow: count({ slow: true }) };
    console.log('differ with a wrong champion, subtitle switch, clock:', c, 'of', made.length);
    expect(c.champion).toBeGreaterThan(made.length / 4);
    expect(c.subtitles).toBeGreaterThan(made.length / 2);
    expect(c.slow).toBeGreaterThan(made.length / 2);
    // the expected side changed: one request's argument off by one
    const changed = made.filter((v) => {
      const at = v.trace.findIndex(e => e[0] === 'animFrame' || e[0] === 'print');
      if (at < 0) return false;
      const trace = v.trace.slice();
      const [op, args, a] = trace[at]!;
      trace[at] = [op, args.map((x, k) => (k === 1 && typeof x === 'number' ? (x + 1) & 0xffff : x)), a];
      return replay({ ...v, trace }) === at;
    }).length;
    expect(changed).toBeGreaterThan(made.length / 2);
  }, 120000);

  it.skipIf(!existsSync(join(program, 'FINALE.EXE')))('the user\'s files: the same requests, by digest', () => {
    const { user } = vectors();
    const files = new Map<string, Uint8Array>();
    for (const n of ['FINALE.PAK', 'FINALE1.PAK', 'FINALE2.PAK']) for (const [k, d] of readPak(readFileSync(join(program, n)))) files.set(k, d);
    const data = readFinaleData(readFileSync(join(program, 'FINALE.EXE')));
    const digest = (v: User, champion: number) => {
      const counts: Record<string, number> = {};
      const env: FinaleEnv = {
        champion, difficulty: v.difficulty, digital: v.digital, now: 1000, data,
        exists: n => files.has(n.toUpperCase()),
        script: n => files.get(n.toUpperCase())!, text: n => files.get(n.toUpperCase())!,
        string: n => packedString(files.get(data.files.texts.toUpperCase())!, n) ?? new Uint8Array(0),
        fontHeight: () => height,
      };
      let height = 0, answer = 0, entries = 0;
      const h = createHash('sha256');
      h.update('[');
      const run = finale(env);
      for (;;) {
        const r = run.next(answer);
        if (r.done) break;
        const [op, raw] = entry(r.value), args = capital(op, raw);
        h.update((entries++ ? ',' : '') + JSON.stringify([op, ...args]));
        if (op === 'setFont') height = args[0] === 'intro' ? 9 : 7;
        const n = (counts[op] = (counts[op] ?? 0) + 1);
        answer = op === 'window' ? (1 | 8 << 8 | 38 << 16 | 128 << 24) : op === 'textWidth' ? 6 * (r.value[1] as number[]).length
          : op === 'openAnim' ? n : op === 'animW' ? 100 : op === 'animH' ? 80 : op === 'animX' ? 7 : op === 'animY' ? 9
            : op === 'bump' ? (n % 16 ? 1 : 0) : op === 'bumpRate' ? 4 | 512 << 16 : op === 'random' ? 0x3000 : op === 'key' ? 0x1b : 0;
      }
      h.update(']');
      return { entries, digest: h.digest('hex') };
    };
    expect(user.length).toBeGreaterThan(2);
    for (const v of user) expect(digest(v, v.champion), `champion ${v.champion}`).toEqual({ entries: v.entries, digest: v.digest });
    const v = user[0]!;
    expect(digest(v, (v.champion + 1) % 4).digest).not.toBe(v.digest);
  }, 120000);
});
