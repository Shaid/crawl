/** Bash, Dismiss, View, Map, the little map, the member picker and the picker of saved games against the program (rules_oracle/rules42.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CARTOGRAPHER, eyeOpen, eyeTiles, eyeWindow, mapTiles, mapWindow, mapWords, markSquare, type Tile } from '../automap';
import { BORDER_STEPS, borderList } from '../frame';
import { ImageMem } from '../image-mem';
import type { ItemWords } from '../item-windows';
import { bash, dismiss, DISMISS_LIST, pickMember, viewNotes, type AskHost, type WindowOp } from '../panel-buttons';
import { CHAR0, CHAR_SIZE, SEED } from '../rules';
import { g } from '../rules-mem';
import { pickerKey, pickerWindow, type PickerState } from '../save-picker';
import type { ServiceWindow } from '../service-windows';
import { heal } from '../rules3';
import { trapDamage } from '../rules4';
import { gatherSplats, splatAt, type Splat } from '../splats';
import { MAZE } from '../walk';

type Op = [string, ...unknown[]];
interface Run {
  start: Record<string, number>; keys: number[]; used: number; waits: Op[][]; end: Op[]; returned: boolean; ret: number; maze?: string; wrote?: [number, number][]; args: number[]; list: number[]; steps: number[]; hp: [number, number, number];
  cond: Record<string, number>; stat: Record<string, number>; seed: number[]; skills: number[]; arg: number; open: number; members: string[]; party: number[]; count: number; after: string[]; games: [string, number][]; files: string[];
}
type Unit = 'border' | 'trap' | 'heal' | 'bash' | 'dismiss' | 'pick' | 'notes' | 'map' | 'eye' | 'games';
type Data = { a4: number; str: Record<string, string>; names: Record<string, string>; texts: [string[], string[]] } & Record<Unit, Run[]>;
const at = (name: string) => new URL(`../rules_oracle/${name}`, import.meta.url);
const FILES = ['vectors/panel-buttons.json.gz', 'generated/panel-buttons.json.gz'].filter((f, i) => i === 0 || (!process.env.MM3_COMMITTED && existsSync(at(f))));

/** what a null control changes */
interface Twist { string?: boolean; maze?: boolean; key?: boolean; strength?: boolean }

function world(d: Data, r: Run, t: Twist) {
  const m = new ImageMem();
  if (r.maze) Buffer.from(r.maze, 'base64').forEach((b, i) => m.w8(g(MAZE) + i, t.maze ? b ^ 0x11 : b));
  r.members?.forEach((name, i) => {
    [...name].forEach((ch, k) => m.w8(g(CHAR0) + i * CHAR_SIZE + k, ch.charCodeAt(0)));
    m.w8(g(CHAR0) + i * CHAR_SIZE + 0x12f, i + 1);
  });
  for (const [k, v] of Object.entries(r.start)) m.w8(g(Number(k)), v);
  const words: ItemWords = {
    string: (o, a) => (a === 0x114e1 ? '\x01' : (t.string ? '.' : '') + d.str[`${o}:${a.toString(16)}`]!),
    name: disp => d.names[String(disp)] ?? '?', list: disp => (disp === DISMISS_LIST ? 0 : (d.a4 + disp) >>> 0),
  };
  return { m, words };
}
/** an address on the program's stack is taken out on both sides */
const clean = (ops: unknown) => JSON.stringify(ops).replace(/(\\u0005) *(?:5ef[0-9a-f]{3}|0)(?=")/g, '$1<local>');
const tiles = (list: readonly Tile[]) => list.flatMap(i => [i.x, i.y, 0x8000, i.frame]);
const opened = (w: ServiceWindow, list?: readonly Tile[]): Op[] => [['w', w.open, w.texts[0], ...(list ? [tiles(list)] : [])], ...w.texts.slice(1).map((x): Op => ['p', x])];

class Out extends Error {}
/** what stands between two waits, compared as it goes */
function script(r: Run, t: Twist) {
  let ops: Op[] = [], used = 0;
  const same = (theirs: Op[] | undefined, where: string) => {
    const mine = clean(ops), want = clean(theirs ?? 'nothing');
    ops = [];
    if (mine !== want) throw new Error(`${where}: ${mine.slice(0, 260)} / ${want.slice(0, 260)}`);
  };
  return {
    emit: (op: Op) => { ops.push(op); },
    key: () => {
      same(r.waits[used], `wait ${used}`);
      const k = r.keys[used++];
      if (k === undefined) throw new Out();
      return t.key && used === 1 ? (k === 27 ? 202 : 27) : k;
    },
    end: (theirs = r.end) => { same(theirs, 'end'); if (used !== r.used) throw new Error(`keys ${used}/${r.used}`); },
  };
}
const equal = (what: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} / ${JSON.stringify(b)}`); };

const blit = (s: Splat): Op => ['splat', s.frame, ...splatAt(s.who)];
/** the members' conditions as the harness set them, as bytes of their records */
const conditions = (m: ImageMem, r: Run) => { for (let i = 0; i < 8; i++) if (r.cond[i]! < 16) m.w8(g(CHAR0) + i * CHAR_SIZE + 0x113 + r.cond[i]!, 1); };

const play: Record<Unit, (d: Data, r: Run, t: Twist) => void> = {
  bash(d, r, t) {
    const { m } = world(d, r, t), s = script(r, t);
    const b = Buffer.from(r.maze!, 'base64'), drawn: Splat[] = [];
    gatherSplats(drawn, () => bash(m, {
      sound: n => s.emit(['cue', n]), 
      condition: i => r.cond[i]!, might: i => r.stat[i]! + (t.strength ? 40 : 0), hurt: (i, n) => s.emit(['hurt', i, n]),
    }));
    equal('splats', drawn.map(blit), r.end.filter(o => o[0] === 'splat'));
    s.end(r.end.filter(o => o[0] !== 'splat'));
    equal('map', [...b].flatMap((v, i) => { const now = m.r8(g(MAZE) + i); return now === v ? [] : [[i, now]]; }), r.wrote);
    equal('dice', [0, 1, 2, 3].map(i => m.r8(g(SEED) + i)), r.seed);
  },
  dismiss(d, r, t) {
    const { m, words } = world(d, r, t), s = script(r, t);
    try { dismiss(m, { words, emit: s.emit, key: s.key }); s.end(); } catch (e) { if (!(e instanceof Out) || r.returned) throw e; }
    equal('count', m.r8(g(-0x1672)), r.count);
    equal('party', Array.from({ length: 8 }, (_, i) => m.r8(g(-0x1670) + i)), r.party);
    equal('records', Array.from({ length: 8 }, (_, i) => {
      let n = '';
      const c = g(CHAR0) + i * CHAR_SIZE;
      for (let k = 0; m.r8(c + k); k++) n += String.fromCharCode(m.r8(c + k));
      return `${n}/${m.r8(c + 0x12f)}`;
    }), r.after);
  },
  pick(d, r, t) {
    const { m, words } = world(d, r, t), s = script(r, t);
    const h: AskHost = { words, emit: (op: WindowOp) => s.emit(op), key: s.key };
    const who = pickMember(m, h, i => [8, 11, 12, 13, 14, 15].includes(r.cond[i]!));
    s.end();
    equal('who', who & 0xffff, r.ret);
  },
  notes(d, r, t) {
    const { m, words } = world(d, r, t), s = script(r, t);
    viewNotes(m, { maps: d.texts[0], quests: d.texts[1] }, { words, emit: s.emit, key: s.key });
    s.end();
  },
  map(d, r, t) {
    const { m, words } = world(d, r, t), s = script(r, t), skill = (k: number) => r.skills.includes(k);
    const list = mapTiles(m, skill);
    // the makers' message about the length of the list: the port only counts
    if (mapWords(list) > 1999) { equal('length', r.waits.length, 2); return; }
    for (const op of opened(mapWindow(m, words, skill), list)) s.emit(op);
    s.key();
    s.emit(['c', 1]);
    s.end();
  },
  eye(d, r, t) {
    const { m, words } = world(d, r, t), s = script(r, t);
    if (r.skills.includes(CARTOGRAPHER)) markSquare(m);
    // when the program draws it: always on a turn or a step, else when it is asked to
    let open = m.r8(g(0x21fc));
    if (!eyeOpen(m)) { if (open) { s.emit(['c', 1]); open = 0; } }
    else if (m.r8(g(-0x32e1)) || r.arg) {
      const w = eyeWindow(m, words), list = eyeTiles(m);
      s.emit(open ? ['p', w.texts[0], tiles(list)] : opened(w, list)[0]!);
      open = 1;
    }
    s.end();
    equal('open', open, r.open);
    const b = Buffer.from(r.maze!, 'base64');
    equal('marks', [...b].flatMap((v, i) => { const now = m.r8(g(MAZE) + i); return now === v ? [] : [[i, now]]; }), r.wrote);
  },
  trap(d, r, t) {
    const { m } = world(d, r, t), drawn: Splat[] = [];
    conditions(m, r);
    const calls = gatherSplats(drawn, () => trapDamage(m, r.args[0]!, r.args[1]! ^ Number(t.key ?? 0), r.args[2]!, { noHalving: true }));
    equal('splats', drawn.map(blit), r.end.filter(o => o[0] === 'splat'));
    equal('cues', calls.map(([, a]) => ['cue', a[0]]), r.end.filter(o => o[0] === 'cue'));
  },
  border(d, r, t) {
    const { m } = world(d, r, t), skill = (k: number) => r.skills.includes(k) !== (t.key ?? false);
    // a sheet's address stands before its pictures, and an empty one behind the last
    const flat = (beat: number) => {
      const out: number[] = [];
      let sheet = -1;
      for (const i of borderList(m, slot => m.r32(g(slot)), skill, beat)) {
        if (i.sheet !== sheet) out.push(0xffff, i.sheet >>> 16, i.sheet & 0xffff);
        sheet = i.sheet;
        out.push(i.x, i.y, i.flags, i.frame);
      }
      return [...out, 0xffff, 0, 0];
    };
    const list = flat(0);
    equal('list', list, r.list.slice(0, list.length));
    equal('steps', [-0x330c, -0x330d, -0x330e].map(c => (m.r8(g(c)) + 1) % BORDER_STEPS), r.steps);
  },
  heal(d, r, t) {
    const { m } = world(d, r, t), drawn: Splat[] = [], c = g(CHAR0) + r.args[0]! * CHAR_SIZE;
    conditions(m, r);
    m.w16(c + 0x126, r.hp[0]);
    gatherSplats(drawn, () => heal({ m, calls: [], o: { maxHp: r.hp[1] } }, c, r.args[1]!));
    equal('pictures', drawn.flatMap((s): Op[] => [blit(s), ['redraw']]), r.end);
    equal('hp', m.r16(c + 0x126), r.hp[2]);
  },
  games(d, r, t) {
    const { words } = world(d, r, t), s = script(r, t);
    const games = r.games.map(([name, level], i) => ({ name, level, file: r.files[i]! }));
    let st: PickerState = { marked: -1, done: false };
    for (const op of opened(pickerWindow(words, games, -1))) s.emit(op);
    try {
      while (!st.done) {
        const next = pickerKey(st, s.key(), games.length, r.start[String(-0x1c4)] !== 0);
        st = next.state;
        if (next.drawn) s.emit(['p', pickerWindow(words, games, st.marked).texts[0]]);
      }
    } catch (e) { if (e instanceof Out && !r.returned) return; throw e; }
    s.emit(['c', 1]);
    s.end();
    equal('game', st.marked & 0xffff, r.ret);
  },
};
const bad = (d: Data, unit: Unit, t: Twist = {}) => d[unit].flatMap((r, n) => { try { play[unit](d, r, t); return []; } catch (e) { return [`run ${n}: ${(e as Error).message}`]; } });

describe.each(FILES)('mm3 panel buttons against the program (%s)', file => {
  const data = JSON.parse(gunzipSync(readFileSync(at(file))).toString()) as Data;
  const units = ['bash', 'dismiss', 'pick', 'notes', 'map', 'eye', 'games', 'trap', 'heal', 'border'] as const;
  it.each(units)('%s does what the program does', unit => { expect(bad(data, unit).slice(0, 3)).toEqual([]); });
  it.each(['dismiss', 'pick', 'notes', 'games'] as const)('%s: sees a changed string', unit => {
    // a party of one is not asked, and a run without a window shows no string
    const shown = data[unit].filter(r => JSON.stringify([r.waits, r.end]).includes('["w"')).length;
    expect(shown).toBeGreaterThan(data[unit].length / 2);
    expect(bad(data, unit, { string: true }).length).toBe(shown);
  });
  it.each(['dismiss', 'pick', 'games'] as const)('%s: sees a changed first key', unit => { expect(bad(data, unit, { key: true }).length).toBeGreaterThan(data[unit].length * 0.4); });
  it.each(['map', 'eye'] as const)('%s: sees changed walls', unit => { expect(bad(data, unit, { maze: true }).length).toBeGreaterThan(data[unit].length * 0.5); });
  it('bash: sees more might', () => { expect(bad(data, 'bash', { strength: true }).length).toBeGreaterThan(data.bash.length * 0.1); });
  it('a trap: sees another kind of harm', () => { expect(bad(data, 'trap', { key: true }).length).toBeGreaterThan(data.trap.length * 0.7); });
  it('the border: sees other skills', () => { expect(bad(data, 'border', { key: true }).length).toBeGreaterThan(data.border.length * 0.7); });
  it('the runs reach what they are for', () => {
    const outdoors = (u: Unit) => data[u].filter(r => r.start[String(-0x3305)]).length;
    expect([outdoors('map') > 0, outdoors('map') < data.map.length, outdoors('eye') > 0]).toEqual([true, true, true]);
    expect(data.bash.filter(r => r.wrote!.length > 1).length).toBeGreaterThan(data.bash.length * 0.2);
    expect(data.dismiss.filter(r => r.count < r.start[String(-0x1672)]!).length).toBeGreaterThan(data.dismiss.length * 0.2);
    expect(data.pick.filter(r => r.ret < 8).length).toBeGreaterThan(data.pick.length * 0.2);
    expect(data.games.filter(r => r.ret < 10).length).toBeGreaterThan(3);
    expect(data.heal.filter(r => r.end.length === 8).length).toBeGreaterThan(data.heal.length * 0.3);
  });
});
