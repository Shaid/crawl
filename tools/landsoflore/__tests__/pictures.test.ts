import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { healing, type MagicHost, type Mem } from '../magic';
import { LolRules } from '../rules';
import { blitFrame, sparkPicture, tintRect, tintTable, type PicCall, type WsaHead } from '../spell-picture';

const path = join(__dirname, '../rules_oracle/vectors/pictures.json.gz');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const RECORDS = 0x362d, PANELX = 0x3625, SEED = 0x3e0c;

interface Member { present: boolean; hp: number; most: number; x: number }
interface Heal { u: 'heal'; target: number; power: number; members: Member[]; large: number[][]; small: number[][]; t: PicCall[] }
interface Spark { u: 'spark'; caster: number; power: number; x: number; depth: number; struck: boolean; heads: [WsaHead, WsaHead]; seed: number; after: number; t: PicCall[] }
interface Blit { u: 'blit'; x: number; y: number; w: number; h: number; frame: string; tlc: string; out: [number, number][] }
interface Tint { u: 'tint'; x: number; y: number; w: number; h: number; shape: string; table: string; out: [number, number][] }
interface Table { u: 'table'; palette: string; mul: number; add: number[]; out: string }

/** the program's call `0a21:022b` and the rest, as the trace names them */
function healTrace(v: Heal, target = v.target): PicCall[] {
  const g = new LolRules({ call: () => 0 });
  const w16 = (a: number, n: number) => { g.fw8(a, n); g.fw8(a + 1, n >> 8); };
  v.members.forEach((m, i) => {
    w16(RECORDS + 0x82 * i, m.present ? 1 : 0); w16(RECORDS + 0x82 * i + 0x39, m.hp); w16(RECORDS + 0x82 * i + 0x3b, m.most);
    w16(PANELX + 2 * i, m.x);
  });
  const t: PicCall[] = [];
  const host = {
    cry: (id: number) => t.push(['cry', id]),
    picture: { out: (c: PicCall) => t.push(c), heads: null, tables: { large: (p: number) => v.large[p === 0 ? 0 : 1]!, small: (p: number) => v.small[p === 0 ? 0 : p === 1 ? 1 : 2]! } },
  } as unknown as MagicHost;
  healing(g as unknown as Mem, target, v.power, host);
  return t;
}

function sparkTrace(v: Spark, depth = v.depth): { t: PicCall[]; seed: number } {
  const g = new LolRules({ call: () => 0 });
  g.w16(SEED, v.seed); g.w16(SEED + 2, v.seed >>> 16);
  const t: PicCall[] = [];
  sparkPicture(c => t.push(c), () => g.rand(), v.heads, v.x, v.power, id => t.push(['cry', id]), () => {
    if (v.struck) t.push(['harm']);
    return { depth, struck: v.struck };
  });
  return { t, seed: (g.u16(SEED) | (g.u16(SEED + 2) << 16)) >>> 0 };
}

describe.skipIf(!existsSync(path))('Lands of Lore spell pictures against the program', () => {
  const all = () => JSON.parse(gunzipSync(readFileSync(path)).toString()) as (Heal | Spark | Blit | Tint | Table)[];
  const of = <T extends { u: string }>(u: T['u']) => (all() as { u: string }[]).filter(v => v.u === u) as T[];
  // the harness notes the healing and curing calls too; the waits, pages and copies are all it keeps of the drawing
  const drawing = (t: PicCall[]) => t.filter(c => c[0] !== 'heal' && c[0] !== 'cure');

  it('the healing picture makes the program\'s calls', () => {
    const v = of<Heal>('heal');
    expect(v.length).toBeGreaterThan(50);
    for (const c of v) expect(healTrace(c)).toEqual(drawing(c.t));
    // a null control: the next member in place of the one asked for
    const one = v.filter(c => c.target === 0 && c.members[1]!.present);
    expect(one.every(c => JSON.stringify(healTrace(c, 1)) !== JSON.stringify(drawing(c.t)))).toBe(true);
  });

  it('the thrown spell makes the program\'s calls and takes its dice', () => {
    const v = of<Spark>('spark');
    expect(v.length).toBeGreaterThan(100);
    for (const c of v) {
      const got = sparkTrace(c);
      expect(got.t).toEqual(c.t);
      expect(got.seed).toBe(c.after);
    }
    // a null control: one step further ahead must change the frames of the sparks (unless a count of 8 or 16 wraps it)
    const far = v.filter(c => c.heads[1].count !== 8);
    expect(far.filter(c => JSON.stringify(sparkTrace(c, c.depth + 1).t) === JSON.stringify(c.t)).length).toBe(0);
  });

  const start = () => Uint8Array.from({ length: 64000 }, (_, i) => (i * 7 + 3) & 255);
  const changed = (s: Uint8Array) => { const b = start(); return [...s.keys()].filter(i => s[i] !== b[i]).map(i => [i, s[i]!]); };

  it('paints an animation frame as the program does', () => {
    const v = of<Blit>('blit');
    expect(v.length).toBeGreaterThan(30);
    let moved = 0;
    for (const c of v) {
      const s = start();
      blitFrame(s, hex(c.frame), c.w, c.h, c.x, c.y, hex(c.tlc));
      expect(changed(s)).toEqual(c.out);
      const t = start();
      blitFrame(t, hex(c.frame), c.w, c.h, c.x, c.y, null);
      if (JSON.stringify(changed(t)) !== JSON.stringify(c.out)) moved++;
    }
    // a null control: without the see-through rows most frames differ
    expect(moved).toBeGreaterThan(v.length / 2);
  });

  it('tints a rectangle and builds the table as the program does', () => {
    const tints = of<Tint>('tint'), tables = of<Table>('table');
    expect(tints.length).toBeGreaterThan(20);
    for (const c of tints) {
      const s = start();
      tintRect(s, hex(c.shape), c.x, c.y, c.w, c.h, hex(c.table));
      expect(changed(s)).toEqual(c.out);
    }
    expect(tables.length).toBeGreaterThan(20);
    let other = 0;
    for (const c of tables) {
      // the first four entries read the stack before the list in the program: left out
      const rest = (t: Uint8Array) => Buffer.from(t).toString('hex').slice(8);
      expect(rest(tintTable(hex(c.palette), c.mul, c.add))).toBe(c.out.slice(8));
      if (rest(tintTable(hex(c.palette), c.mul, c.add, 256, false)) !== c.out.slice(8)) other++;
    }
    // a null control: taking the four colours it passes over must change some tables
    expect(other).toBeGreaterThan(0);
  });
});
