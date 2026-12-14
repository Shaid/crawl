/**
 * The play screen (game-rules section 15, pass 10): Bane's window system and the exploration-screen routines run under the Unicorn
 * harness (oracle/screen.py) render the whole 320 x 200 display; tools/wizardry6/screen.ts must give the same picture.
 *  - screen-vectors.json: synthetic fonts, portraits, message text and status tables (no retail bytes), varied parties; the hash of
 *    the picture and of each 8-row band.
 *  - screen-retail-vectors.json: the user's WFONT / WPORT files, Bane's status tables and the decoded message text (hashes only;
 *    skipped without data/wizardry6/amiga or the generated messages-full.json).
 * Null controls: one HP point, one font byte, another portrait and a missing exploration bottom each change the picture.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderPlayScreen, W6Screen, W6Fonts, memberRect, EXPLORE_ICONS } from '../screen.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { inputOf, hashes, memberBytes, type ScreenFile } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (n: string, env?: string) => JSON.parse(readFileSync(env && process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n), 'utf8')) as ScreenFile;
/** W6_SCREEN_VECTORS / W6_SCREEN_RETAIL point at larger generated sets (oracle/generated/) */
const V = load('screen-vectors.json', 'W6_SCREEN_VECTORS');
const files = Object.fromEntries(Object.entries(V.files!).map(([k, v]) => [k, new Uint8Array(Buffer.from(v, 'base64'))]));
const msgOf = (v: { msgs?: Record<string, string> }) => (id: number) => v.msgs?.[String(id)];

function bandsDiff(a: string[], b: string[]): number[] { return a.map((x, i) => (x === b[i] ? -1 : i)).filter(i => i >= 0); }

describe('play screen vs the game (synthetic fonts and text)', () => {
  it('every vector renders the harness picture', () => {
    const bad: string[] = [];
    V.vectors.forEach((v, i) => {
      const pic = renderPlayScreen(inputOf(v, files, v.tables!, msgOf(v))).screen.indices();
      const h = hashes(pic);
      if (h.sha !== v.sha) bad.push(`#${i} bands ${bandsDiff(h.bands, v.bands).join(',')}`);
    });
    expect(bad).toEqual([]);
    expect(V.vectors.length).toBeGreaterThanOrEqual(40);
    // the set covers 1..6 members, both screen variants, all conditions in the tables
    expect(new Set(V.vectors.map(v => v.party.length)).size).toBe(6);
    expect(V.vectors.some(v => !v.explore)).toBe(true);
  });

  it('null controls: an HP point, a font byte, a portrait and the bottom each change the picture', () => {
    const v = V.vectors.find(x => x.party.length >= 2 && x.explore)!;
    const base = hashes(renderPlayScreen(inputOf(v, files, v.tables!, msgOf(v))).screen.indices()).sha;
    expect(base).toBe(v.sha);
    const hp = structuredClone(v); hp.party[0]!.hp = hp.party[0]!.hp === 0 ? hp.party[0]!.hpMax : 0;
    expect(hashes(renderPlayScreen(inputOf(hp, files, v.tables!, msgOf(v))).screen.indices()).sha).not.toBe(v.sha);
    const f2 = { ...files, 'wfont3.ega': files['wfont3.ega']!.slice() }; f2['wfont3.ega']![0x1b * 32 + 3] ^= 0x10;
    expect(hashes(renderPlayScreen(inputOf(v, f2, v.tables!, msgOf(v))).screen.indices()).sha).not.toBe(v.sha);
    // a formation position only picks the font-2 tiles the portrait is installed at: swapping two members' positions changes nothing
    const sw = structuredClone(v); [sw.pos[0], sw.pos[1]] = [sw.pos[1]!, sw.pos[0]!];
    expect(hashes(renderPlayScreen(inputOf(sw, files, v.tables!, msgOf(v))).screen.indices()).sha).toBe(v.sha);
    const pt = structuredClone(v); pt.party[0]!.portrait = (pt.party[0]!.portrait + 1) % 42;
    expect(hashes(renderPlayScreen(inputOf(pt, files, v.tables!, msgOf(v))).screen.indices()).sha).not.toBe(v.sha);
    const nb = structuredClone(v); nb.explore = false;
    expect(hashes(renderPlayScreen(inputOf(nb, files, v.tables!, msgOf(v))).screen.indices()).sha).not.toBe(v.sha);
  });

  it('the window system: priorities, ownership, deferred drawing and the unowned fill', () => {
    const fonts = new W6Fonts({ wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!) });
    const s = new W6Screen(fonts);
    const a = s.create(2, 2, 6, 3, 5, -1, 0, 0), b = s.create(4, 3, 6, 3, 9, -2, 0, 0);
    expect(s.list).toEqual([b, a]);                       // higher priority first
    expect(s.owner[3 * 40 + 4]! & 0x7f).toBe(1);          // b's inner cell
    expect(s.owner[2 * 40 + 2]! & 0x7f).toBe(2);          // a's corner, outside b's outer rectangle (x 3..10, y 2..6)
    s.begin(b);
    expect(s.owner[3 * 40 + 4]! & 0x7f).toBe(2);          // a takes b's cells back while b is deferred
    s.flush();
    expect(s.indices()[(3 * 8) * 320 + 9 * 8]).toBe(8);   // (9,3) is released by b and nobody below covers it: colour 8
    expect(s.indices()[0]).toBe(0);                       // a cell nobody ever owned is not drawn
    s.end(b); s.flush();
    expect(s.owner.every(o => o < 0x80)).toBe(true);
  });

  it('pointer regions come from the routines (member boxes, command icons)', () => {
    expect(memberRect(0)).toEqual({ x: 1, y: 5, w: 7, h: 4 });
    expect(memberRect(5)).toEqual({ x: 32, y: 13, w: 7, h: 4 });
    expect(EXPLORE_ICONS.turn).toEqual({ x: 12, y: 3, w: 4, h: 2 });
  });
});

const R = load('screen-retail-vectors.json', 'W6_SCREEN_RETAIL');
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every(n => existsSync(resolve(RETAIL_DIR, n))) && existsSync(msgPath);

describe.skipIf(!haveRetail)('play screen vs the game (the user\'s fonts, portraits, tables and text)', () => {
  it('every retail vector renders the harness picture', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(resolve(RETAIL_DIR, `${n.toUpperCase()}.EGA`)));
    const data = dataHunk(new Uint8Array(readFileSync(resolve(RETAIL_DIR, 'Bane'))));
    const off = 0x7ffe - 30602;
    const tables = Array.from({ length: 16 }, (_, k) => (data[off + 2 * k]! << 8) | data[off + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const bad: number[] = [];
    R.vectors.forEach((v, i) => {
      const pic = renderPlayScreen(inputOf(v, rf, tables, id => msgs[String(id)])).screen.indices();
      if (hashes(pic).sha !== v.sha) bad.push(i);
    });
    expect(bad).toEqual([]);
    // null control: the record bytes matter here too
    const v = structuredClone(R.vectors[0]!); v.party[0]!.hp = v.party[0]!.hp === v.party[0]!.hpMax ? 0 : v.party[0]!.hpMax; v.party[0]!.name += 'Q';
    expect(hashes(renderPlayScreen(inputOf(v, rf, tables, id => msgs[String(id)])).screen.indices()).sha).not.toBe(R.vectors[0]!.sha);
    expect(memberBytes(R.vectors[0]!.party[0]!).length).toBe(432);
  });
});
