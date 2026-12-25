/** `scene.ts` against START.EXE's draw calls (`rules_oracle/scene.py`): made-up views call for call, and the user's
 * levels by hash, through the port's own level loader and picture tables. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decompressInf, parseInfLevelData } from '../decode-inf.ts';
import { readDataSegment } from '../remake/exe.ts';
import { linkLevelItems, loadItems } from '../items.ts';
import { installShapes2, loadLevel2 } from '../remake/level.ts';
import { B, Game2 } from '../remake/rules.ts';
import { buttonRect, decorationRects, drawCompass, drawObjects, setupView, type MonsterOp } from '../scene.ts';

type Call = (string | number)[];
interface Vector { block: number; dir: number; pokes: [number, string][]; script: string; calls: Call[]; compass: Call[] }
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/scene.json.gz'))).toString()) as Vector[];
/** a monster's colour table is set before its picture: the flash and stone tables are in the program's data segment
 * (DS = 0x3B16), the variants' behind the pointer at DS:9318 (made up: 9000:0100) */
const asCalls = (ops: MonsterOp[], name: (p: number) => string | number = p => p): Call[] =>
  ops.flatMap((o): Call[] => {
    if (o.op === 'clip') return [['clip', o.x, o.y, o.w, o.h]];
    const remap: Call[] = o.tint ? [['remap', o.tint === 'hit' ? 0x23a8 : 0x23b8, 0x3b16]] : o.pal !== undefined ? [['remap', (0x100 + o.pal) & 0xffff, 0x9000]] : [];
    return [...remap, [(o.mirror ? 'mirror' : 'draw') + (remap.length ? '-remap' : ''), name(o.ptr), o.x, o.y, ...(o.scale ? [o.scale] : [])]];
  });

/** without the window calls that set the window already in force (see `narrowed` in the oracle) */
const once = (calls: Call[]) => {
  let last = '';
  return calls.filter(c => { if (c[0] !== 'clip') return true; const t = JSON.stringify(c), same = t === last; last = t; return !same; });
};
function play(v: Vector, spoil: (g: Game2) => void = () => {}): boolean {
  const g = new Game2({ call: () => 0 });
  for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
  spoil(g);
  const script = Buffer.from(v.script, 'hex');
  setupView(g, v.block, v.dir);
  const ops = drawObjects(g, p => ({ h: script[(p & 0xffff) + 1]!, w: script[(p & 0xffff) + 2]! }));
  const compass = drawCompass(g).map(c => ['compass', c.ptr, c.x, c.y]);
  return JSON.stringify(once(asCalls(ops))) === JSON.stringify(v.calls) && JSON.stringify(compass) === JSON.stringify(v.compass);
}

describe('EOB2 object pass and compass equal START.EXE', () => {
  it('on made-up views', () => {
    expect(vectors.length).toBeGreaterThan(150);
    expect(vectors.map((v, i) => (play(v) ? -1 : i)).filter(i => i >= 0).slice(0, 8)).toEqual([]);
  });
  it('null control: monsters without the places\' table or their scaling are caught', () => {
    for (const spoil of [(g: Game2) => g.d.fill(0, 0x4f1, 0x505), (g: Game2) => g.d.fill(0, 0x4ae, 0x4b1)]) {
      expect(vectors.filter(v => !play(v, spoil)).length).toBeGreaterThan(5);
    }
  });
  it('null control: things in flight drawn in another order of quarters, or without their sizes, are caught', () => {
    for (const spoil of [(g: Game2) => g.d.fill(0, 0x6af, 0x6c3), (g: Game2) => g.d.fill(0, 0x667, 0x6af)]) {
      expect(vectors.filter(v => !play(v, spoil)).length).toBeGreaterThan(15);
    }
  });
  it('null controls: the first game\'s door index, doorway rows left out, or no scatter of the items, are caught', () => {
    for (const spoil of [(g: Game2) => g.d.set(g.d.slice(0x620, 0x640).map(t => t + 1), 0x620), (g: Game2) => g.d.fill(0, 0x45e, 0x466), (g: Game2) => g.d.fill(0, 0x48e, 0x49e)]) {
      expect(vectors.filter(v => !play(v, spoil)).length).toBeGreaterThan(30);
    }
  });
});

interface Hits { pokes: [number, string][]; script: string; wall: number; first: number; decor: number[][]; button: number[][] }
const hits = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/hits.json.gz'))).toString()) as Hits[];

describe('EOB2 click rectangles equal START.EXE', () => {
  it('decorations and door buttons on made-up tables', () => {
    const wrong = hits.filter(v => {
      const g = new Game2({ call: () => 0 });
      for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
      const script = Buffer.from(v.script, 'hex');
      const head = (p: number) => (p ? { h: script[(p & 0xffff) + 1] ?? 0, w: script[(p & 0xffff) + 2] ?? 0 } : { h: 0, w: 0 });   // a null pointer reads zeros
      return JSON.stringify(decorationRects(g, v.first, head)) !== JSON.stringify(v.decor) || JSON.stringify([buttonRect(g, v.wall, head)]) !== JSON.stringify(v.button);
    });
    expect([hits.length, wrong.length]).toEqual([100, 0]);
  });
});

const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga');
const levels = JSON.parse(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/scene-levels.json'), 'utf8')) as { fixed: string; levels: { level: number; poses: [number, number, string][] }[] };

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 doors and decorations of the user\'s levels equal START.EXE', () => {
  const file = (n: string) => new Uint8Array(readFileSync(join(DATA, n)));
  it('the start-up cuts for the wall of force and the compass', () => {
    const g = new Game2({ call: () => 0 }, readDataSegment(file('START.EXE')));
    const inf = decompressInf(file('LEVEL1.INF'));
    loadLevel2(g, 1, inf, file(parseInfLevelData(inf).mazStem.toUpperCase()));
    const shapes = installShapes2(g, inf, 0, n => file(n));
    const named = (at: number) => { const s = shapes.get(g.u32(at)); return s ? `${s.page},${s.x},${s.y},${s.w},${s.h}` : '?'; };
    const cuts = { force: Array.from({ length: 6 }, (_, i) => named(0xcc40 + 4 * i)), compass: Array.from({ length: 12 }, (_, i) => named(0x92a8 + 4 * i)),
      items: Array.from({ length: 41 }, (_, i) => named(0xde20 + 4 * i)) };
    expect(createHash('sha256').update(JSON.stringify(cuts)).digest('hex').slice(0, 16)).toBe(levels.fixed);
  });
  it('by hash, from poses that face a door, a decoration, items or monsters', () => {
    const ds = readDataSegment(file('START.EXE'));
    const wrong: string[] = [];
    let views = 0, drawn = 0;
    for (const l of levels.levels) {
      const inf = decompressInf(file(`LEVEL${l.level}.INF`));
      const g = new Game2({ call: () => 0 }, ds.slice());
      loadLevel2(g, l.level, inf, file(parseInfLevelData(inf).mazStem.toUpperCase()));
      const shapes = installShapes2(g, inf, 0, n => file(n));
      loadItems(g, file('ITEM.DAT'), file('ITEMTYPE.DAT'));
      g.w16(B.level, l.level);
      for (let b = 0; b < 1024; b++) g.w16(g.block(b) + 6, 0);
      linkLevelItems(g);
      const image = g.d.slice();
      const header = (p: number) => shapes.get(p) ?? { h: 0, w: 0 };
      const name = (p: number) => { const s = shapes.get(p); return s ? `${s.page},${s.x},${s.y},${s.w},${s.h}` : `?${p.toString(16)}`; };
      for (const [block, dir, sha] of l.poses) {
        g.d.set(image);
        g.w16(B.level, l.level);
        setupView(g, block, dir);
        // (the colour tables of the variants are named by their place behind the pointer, not by address)
        const calls = once(asCalls(drawObjects(g, header), name).map(c => (c[0] === 'remap' ? ['remap', ((c[1] as number) - 0x100) & 0xffff] : c)));
        views++;
        drawn += calls.filter(c => c[0] !== 'clip').length;
        if (createHash('sha256').update(JSON.stringify(calls)).digest('hex').slice(0, 16) !== sha) wrong.push(`${l.level}:${block}:${dir}`);
      }
    }
    console.log(`level views: ${views}, ${drawn} shapes, ${wrong.length} differ`);
    expect([wrong.length, wrong.slice(0, 10)]).toEqual([0, []]);
    expect(drawn).toBeGreaterThan(500);
  });
});
