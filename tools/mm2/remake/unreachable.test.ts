/**
 * The branches the MM2 ports throw on instead of guessing (docs/remake-runtime-interpreter-inventory.md, "Branches the ports keep as throws"): each is shown
 * unreachable in the remake's play by what gates it. The throws stay as guards.
 *
 * - The area-picture free / reload pair CODE+0x1542 / 0x5080 (textlayer.ts `saveUnder` / `close`, explore.ts `reloadPictures` for D and the cleanup, the services'
 *   cleanup): gated by A4-31207, which only CODE+0x1542 sets (one MOVE.B #1 in CODE); CODE+0x1542 runs only when the save-under finds less free memory than the
 *   window needs, and the layer's AvailMem answer (512 KB) is above every window the 40 x 24 screen can hold.
 * - The encounter picture's free in CODE+0x3266(-1) -> 0x23C8C (explore.ts `encounterOff`, svc-common `encOff`): the handle A4-31230 and the box A4-852 are set
 *   only by the picture's load (CODE+0x3208, 0x23AE0), which the remake never runs (the views draw the encounter picture from the state); no port writes them
 *   other than 0.
 * - The temple's / guild's spell-known check CODE+0x458A past its buffer (svc-temple.ts `knows`, a spell id of 96 or more): the ids come from the DATA tables
 *   A4-26338 (guild) and A4-26378 - 0x30 (temple), five towns x four, which no code writes; all are below 96.
 * Code-level ones (no test needed beyond the code): the blacksmith's stock list is A..F - 0x40 = 1..6 (5 / 6 mirror the pack, never `stock`'s table), the tavern's
 * drink is A..F - 0x41 = 0..5 of a 7-entry jump table, the quest item search runs inside loops over the party (size >= 1), the quest reward's amount is set in
 * the same iteration that makes the count non-zero.
 * Needs the user's files for the CODE census and the tables; no retail bytes are asserted (addresses and counts only).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Mm2Engine, type Mm2World, type Mm2State } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { Mm2Exe } from '../../mm-classic/mm2/exe';
import { g } from '../rules-mem';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);

/** the writes of A4-relative byte / word / long `d` in CODE: MOVE.x ea,(d16,A4), CLR / Scc / ADDQ / SUBQ (d16,A4), MOVE.x #imm,(d16,A4) (with the value) */
function writers(code: Uint8Array, d: number): string[] {
  const r16 = (a: number) => (code[a] << 8) | code[a + 1], w = d & 0xffff, out: string[] = [];
  for (let i = 6; i < code.length - 1; i += 2) {
    if (r16(i) !== w) continue;
    const op = r16(i - 2), o4 = r16(i - 4), o6 = r16(i - 6);
    if ((op & 0xc000) === 0 && (op & 0x3000) && (op & 0x0fc0) === 0x0940) out.push(`move ${(i - 2).toString(16)}`);
    if ((op & 0xff3f) === 0x422c) out.push(`clr ${(i - 2).toString(16)}`);
    if ((op & 0xf0ff) === 0x50ec) out.push(`scc ${(i - 2).toString(16)}`);
    if ((op & 0xf03f) === 0x502c || (op & 0xf03f) === 0x512c) out.push(`addq ${(i - 2).toString(16)}`);
    if (o4 === 0x197c || o4 === 0x397c) out.push(`imm ${(i - 4).toString(16)} #${r16(i - 2)}`);
    if (o6 === 0x297c) out.push(`imml ${(i - 6).toString(16)}`);
  }
  return out;
}

/** every TypeScript module the remake runs (not tests, not the interpreter oracles) under these roots */
function sources(): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (!['__tests__', 'rules_oracle', 'dos_oracle', 'node_modules', 'generated', 'probes', 'balance'].includes(n)) walk(p); continue; }
      if (!n.endsWith('.ts') || n.endsWith('.test.ts') || ['m68k.ts', 'cpu.ts', 'screenrun.ts'].includes(n)) continue;
      out.push({ file: p, text: readFileSync(p, 'utf8') });
    }
  };
  for (const r of ['tools/mm2', 'tools/mm-classic', 'tools/mm1-on-mm2']) walk(resolve(r));
  return out;
}

describe('MM2 port throws: unreachable in the remake (no retail data)', () => {
  it('the save-under never needs CODE+0x1542: the largest window of the 40 x 24 screen asks less than the 512 KB answer', () => {
    // textlayer.ts saveUnder: size = ((ht * 8) * wd * 5 >> 10) + 10 KB (signed words)
    let worst = 0;
    for (let wd = 1; wd <= 40; wd++) for (let ht = 1; ht <= 24; ht++) {
      const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
      let size = s16(Math.imul(Math.imul(s16(ht << 3), wd), 5));
      size = s16((size >> 10) + 10);
      worst = Math.max(worst, size);
    }
    expect(worst).toBeLessThan(0x80000 >> 10);
  });
  it('no module the remake runs writes A4-31207 / -31230 / -852 other than 0, nor the guild / temple spell tables', () => {
    const bad: string[] = []; let seen = 0;
    const re = /\.w(?:8|16|32)\(\s*(?:A|g)\(\s*-(31207|31230|852|26338|26378|26318|26358)\s*\)[^,]*,\s*([^)]*)\)/g;
    for (const { file, text } of sources()) {
      for (const mm of text.matchAll(re)) if (++seen && (mm[2].trim() !== '0' || ['26338', '26378', '26318', '26358'].includes(mm[1]))) bad.push(`${file}: ${mm[0]}`);
    }
    expect(bad).toEqual([]);
    expect(seen).toBeGreaterThan(3);   // null control: the scan sees the ports' writes of 0 (explore.ts encounterOff, the map loader)
  });
});

describe.skipIf(!have)('MM2 port throws: the gates in the user\'s files', () => {
  it('CODE census: A4-31207 is set (to 1) only in CODE+0x1542; A4-31230 / -852 only by the picture load; a new game holds 0 in each', () => {
    const code = new Mm2Exe(world().exe!).code;
    const nz = (d: number) => writers(code, d).filter(s => !s.startsWith('clr'));
    expect(nz(-31207)).toEqual(['imm 1580 #1']);      // inside CODE+0x1542 (free the area pictures)
    expect(nz(-31230)).toEqual(['move 3208']);        // the encounter picture shown (CODE+0x3266's load branch)
    expect(nz(-852)).toEqual(['move 23ae0']);         // the composed box (CODE+0x23A92)
    const st = Mm2Engine.newGame(world(), 1) as Mm2State;
    expect([st.mem.r32(g(-31230)), st.mem.r32(g(-852)), st.mem.r8(g(-31207)), st.mem.r8(g(-24894))]).toEqual([0, 0, 0, 0]);
    // null control: the census sees a write it is told about (A4-31056, the redraw flags, has many)
    expect(writers(code, -31056).length).toBeGreaterThan(5);
  });
  it('the guild and temple offer only spell ids below 96 (CODE+0x458A stays inside its buffer)', () => {
    const m = (Mm2Engine.newGame(world(), 1) as Mm2State).mem;
    for (let o = 0; o < 20; o++) {
      expect(m.r8(g(-26338) + o), `guild ${o}`).toBeLessThan(96);
      const t = m.r8(g(-26378) + o);
      expect(t, `temple ${o}`).toBeGreaterThanOrEqual(0x30);
      expect(t - 0x30, `temple ${o}`).toBeLessThan(96);
    }
  });
});
