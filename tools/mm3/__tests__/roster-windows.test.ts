/** What the roster screen and creation put on the screen against the program, at every wait (made-up state and strings; rules_oracle/rules39.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { dataHunkOf } from '../remake/data-hunk';
import { createDraws, rosterDraws, type Draw, type Lists, type ScreenWords, type Sprite } from '../roster-windows';
import { createScreen, rosterScreen } from '../roster';
import { StrictMem } from '../rules-mem';
import { EXE } from './retail';
import { load } from './vectors';

type Listed = (string | number[])[];
type Ev = unknown[];
interface Run { unit: 'roster' | 'create'; keys: number[]; yes: number[]; name: number[]; returned: boolean; own: Record<string, number>; roster: Record<string, string>; waits: [string, Ev[]][] }
interface Vectors { a4: number; str: Record<string, string>; names: Record<string, string>; runs: Run[] }

const ROSTER = 0x602000, SIZE = 0x130, FRAME = 0x3000000, NAMES = 0x700000;
const TABLES: Record<string, [number, number]> = { class: [-0x483e, 10], race: [-0x4812, 5], sex: [-0x47ee, 2], align: [-0x47fa, 3], attr: [-0x478e, 7], pick: [-0x52a2, 2] };
/** our values for the lists the program keeps on its stack */
const STACK = { S18: 0x18, S2c: 0x2c, esc: 0xe5c } as const;

/** the screen's own stack frame is not part of the state */
class Mem extends StrictMem {
  private frame = new Map<number, number>();
  override r8(a: number) { return a >= FRAME ? this.frame.get(a) ?? 0 : super.r8(a); }
  override w8(a: number, v: number) { if (a >= FRAME) this.frame.set(a, v & 0xff); else super.w8(a, v); }
}

const listed = (l: Lists): Record<string, Listed> => Object.fromEntries(Object.entries(l).map(([h, items]) => {
  const out: Listed = [];
  let sheet = '';
  for (const i of items as Sprite[]) {
    if (i.sheet !== sheet || i.sheet.startsWith('face')) out.push(sheet = i.sheet);
    out.push([i.x, i.y, (i.flags << 16) >> 16, i.frame]);
  }
  return [Number(h).toString(16), out];
}));
const ours = (d: Draw | ['sound', number] | ['name'] | ['create'] | ['member', number]): Ev =>
  d[0] === 'w' ? ['w', d[1], d[2], listed(d[3])] : d[0] === 'p' ? ['p', d[1], listed(d[2])] : [...d];

/** the program's trace with its stack lists under our values */
function wanted(v: Vectors, ev: Ev): Ev {
  const name = (hex: string) => {
    const t = hex.trim();
    if (t in STACK) return STACK[t as keyof typeof STACK];
    const a = parseInt(t, 16);
    return Math.abs(a - v.a4) < 0x8000 ? a : STACK.esc;
  };
  // eslint-disable-next-line no-control-regex
  const text = (s: string) => s.replace(/\x05([ 0-9a-fSc]{8})/g, (_, h: string) => `\x05${name(h).toString(16).padStart(8)}`);
  const lists = (l: Record<string, Listed>) => Object.fromEntries(Object.entries(l).map(([h, x]) => [name(h).toString(16), x]));
  if (ev[0] === 'w') return ['w', ev[1], text(ev[2] as string), lists(ev[3] as Record<string, Listed>)];
  if (ev[0] === 'p') return ['p', text(ev[1] as string), lists(ev[2] as Record<string, Listed>)];
  if (ev[0] === 'confirm' || ev[0] === 'box') return [ev[0], text(ev[1] as string)];
  return ev;
}

const committed = load('roster-windows') as unknown as Vectors;
const full = new URL('../rules_oracle/generated/roster-windows.json.gz', import.meta.url);
const sets: [string, Vectors][] = [['committed', committed]];
if (!process.env['MM3_COMMITTED'] && existsSync(full)) sets.push(['generated', JSON.parse(gunzipSync(readFileSync(full)).toString('utf8')) as Vectors]);

interface Wrong { string?: boolean; other?: boolean }

describe.skipIf(!existsSync(EXE))('mm3 roster and creation screens: what is drawn', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);

  /** the port's trace and the program's, wait by wait; `wrong` changes the expected side's inputs */
  function run(v: Vectors, r: Run, wrong: Wrong = {}): [Ev[], Ev[]] {
    const init: Record<number, number> = {};
    for (let i = 0; i < 0x10000; i++) init[v.a4 - 0x7ffe + i] = data[i] ?? 0;
    for (const [d, x] of Object.entries(r.own)) init[v.a4 - 0x7ffe + Number(d)] = x;
    for (let i = 0; i < 30 * SIZE; i++) init[ROSTER + i] = 0;
    for (const [i, hex] of Object.entries(r.roster)) hex.match(/../g)!.forEach((b, k) => { init[ROSTER + Number(i) * SIZE + k] = parseInt(b, 16); });
    const pointed = new Map<number, string>();
    let spare = NAMES;
    for (const [kind, [d, n]] of Object.entries(TABLES)) for (let k = 0; k < n; k++) {
      pointed.set(spare, v.names[`${kind}${k}`]!);
      for (let b = 0; b < 4; b++) init[v.a4 + d + 4 * k + b] = (spare >>> (24 - 8 * b)) & 0xff;
      spare += 32;
    }
    const m = new Mem(init, {});
    const words: ScreenWords = {
      string: (o, at) => { const s = v.str[`${o}:${at.toString(16)}`]!; return wrong.string ? s.replace(/[a-h]/, 'z') : s; },
      pointed: a => pointed.get(a)!,
      list: n => (typeof n === 'number' ? v.a4 + n : STACK[n]),
      face: p => `face ${wrong.other ? p + 1 : p}`,
    };
    const got: Ev[] = [], waits: Ev[] = [];
    const emit = (d: Parameters<typeof ours>[0]) => got.push(ours(d));
    const keys = [...r.keys], yes = [...r.yes], out = new Error('out of input');
    const wait = (what: string) => { waits.push([what, got.splice(0)]); };
    const key = () => { wait('key'); if (!keys.length) throw out; return keys.shift()!; };
    let returned = false;
    try {
      if (r.unit === 'roster') {
        const d = rosterDraws(m, words, ROSTER, emit);
        rosterScreen(m, ROSTER, {
          key, drawn: d.drawn, picking: d.picking,
          confirm: (what, who, price) => { d.confirm(what, who, price); wait('yes'); if (!yes.length) throw out; return yes.shift()! !== 0; },
          say: d.say,
          sound: n => emit(['sound', n]),
          member: i => emit(['member', i]),
          create: () => { d.leaving(); emit(['create']); },
          store: () => {},
        });
        d.exit();
      } else {
        const d = createDraws(m, words, emit);
        d.start();
        createScreen(m, ROSTER, {
          key: (_, want) => { const k = key(); if (want === 'notice') d.closePrompt(); return k; },
          name: () => { d.prompt('name'); wait('name'); d.closePrompt(); return r.name; },
          sound: n => emit(['sound', n]),
          pick: d.pick, draw: d.draw,
          unchosen: () => d.prompt('unchosen'),
          mouse: () => ({ get x() { return m.r16(v.a4 - 0x1c6); }, get y() { return m.r16(v.a4 - 0x1c8); } }),
        });
      }
      returned = true;
    } catch (e) { if (e !== out) throw e; }
    if (returned) wait('end');
    return [waits, r.waits.map(([what, evs]) => [what, evs.map(e => wanted(v, e))])];
  }

  /** the program's cursor ran past its ten classes: what it then draws comes from its stack (see roster.test.ts) */
  const astray = (r: Run) => r.unit === 'create' && r.waits.some(([, evs]) => evs.some(e => e[0] === 's' && e[2] === 0x3f && (e[4] as number) > 0x95 + 12 * 2));

  for (const [name, v] of sets) for (const unit of ['roster', 'create'] as const) {
    it(`draws what the program draws: ${unit}, ${name}`, async () => {
      const runs = v.runs.filter(r => r.unit === unit && !astray(r));
      let waits = 0;
      const bad: string[] = [];
      for (const [i, r] of runs.entries()) {
        const [a, b] = run(v, r);
        waits += b.length;
        const at = b.findIndex((w, k) => JSON.stringify(w) !== JSON.stringify(a[k]));
        if (at >= 0 || a.length !== b.length) {
          const x = a[at]?.[1] as Ev[] | undefined, y = b[at]?.[1] as Ev[] | undefined;
          const k = y?.findIndex((e, j) => JSON.stringify(e) !== JSON.stringify(x?.[j])) ?? -1;
          const p = JSON.stringify(x?.[k]) ?? '', q = JSON.stringify(y?.[k]) ?? '';
          let c = 0;
          while (c < p.length && p[c] === q[c]) c++;
          bad.push(`run ${i} wait ${at}/${b.length} (${a.length}) ${a[at]?.[0]} ${b[at]?.[0]} event ${k} (${x?.length}/${y?.length}) at ${c}: ${p.slice(Math.max(0, c - 60), c + 80)} || ${q.slice(Math.max(0, c - 60), c + 80)} :: ${JSON.stringify(x?.map(e => String(e).slice(0, 40)))} // ${JSON.stringify(y?.map(e => String(e).slice(0, 40)))}`);
        }
        if (i % 20 === 19) await new Promise(done => setImmediate(done));
      }
      expect({ n: bad.length, first: bad.slice(0, 4) }).toEqual({ n: 0, first: [] });
      console.log(`${unit} ${name}: ${runs.length} whole screens, ${waits} waits, ${v.runs.filter(r => r.unit === unit && astray(r)).length} without verdict`);
    }, 200000);
  }

  it('can tell a wrong version apart', () => {
    for (const unit of ['roster', 'create'] as const) {
      const runs = committed.runs.filter(r => r.unit === unit && !astray(r));
      for (const wrong of [{ string: true }, { other: true }]) {
        const differ = runs.filter(r => { try { const [a, b] = run(committed, r, wrong); return JSON.stringify(a) !== JSON.stringify(b); } catch { return true; } }).length;
        expect(differ).toBeGreaterThan(runs.length / 2);
      }
    }
  }, 200000);
});
