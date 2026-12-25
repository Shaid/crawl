/**
 * The SNES monsters as the remake's fights use them (tools/wizardry6/remake/monster-art.ts): one sheet per picture record (grey = colour number 0..31) and an
 * index of integers. Format: docs/wizardry6/snes/data-structure.md 3.11 / 3.11.1. Offline tooling; output is gitignored.
 *
 * Usage: npm run w6:snes:monsters   (npx tsx tools/wizardry6/snes/export-remake-monsters.ts <path-to-sfc>)
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { readBinary, writeJson, writePNG } from '@seer-project/pipeline';
import { shelfPack } from '@seer-project/core';
import { bgr555ToRGB, decodeTile4bpp } from '../../shared/snes-ppu';
import { decodeLzss } from '../../shared/snes-lzss';
import type { MonsterArtIndex } from '../remake/monster-art';

const TABLE = 0x200000, MONSTERS = 250, POOL = 0x2003ec, RECORDS = 100, COLOURS = 0x10764;
const file = (bank: number, a: number) => (bank & 0x7f) * 0x8000 + a - 0x8000;

export interface MonsterSheet { width: number; height: number; px: Uint8Array }
/** the index and the 100 sheets from the ROM */
export function monsterArt(rom: Uint8Array): { index: MonsterArtIndex; sheets: MonsterSheet[] } {
  const u16 = (o: number) => rom[o]! | (rom[o + 1]! << 8);
  const index: MonsterArtIndex = { v: 1, monsters: [], palettes: [], records: [] }, pals = new Map<number, number>();
  for (let i = 0; i < MONSTERS; i++) {
    const rec = (file(0, u16(TABLE + 4 * i)) + 0x200000 - POOL) / 7, at = u16(TABLE + 4 * i + 2);
    if (!Number.isInteger(rec) || rec < 0 || rec >= RECORDS) throw new Error(`monster ${i}: no picture record`);
    if (!pals.has(at)) {
      pals.set(at, index.palettes.length);
      index.palettes.push(Array.from({ length: 32 }, (_, c) => { const [r, g, b] = bgr555ToRGB(u16(COLOURS + at + 2 * c)); return (r << 16) | (g << 8) | b; }));
    }
    index.monsters.push(rec === 0 ? null : [rec, pals.get(at)!]);   // record 0 is the table's empty picture
  }
  const sheets: MonsterSheet[] = [];
  for (let r = 0; r < RECORDS; r++) {
    const o = POOL + 7 * r, chr = decodeLzss(rom, file(rom[o + 2]!, u16(o)) + 2).data, tiles = chr.length >> 5, bank = rom[o + 5]!, head = file(bank, u16(o + 3));
    const chain: number[] = [];
    let cur = head + 5;
    while (!chain.includes(cur) && chain.length < 255) { chain.push(cur); cur = file(bank, u16(cur)); }
    const cells: { w: number; h: number; dx: number; dy: number; px: Uint8Array }[] = [], seen = new Map<string, number>();
    const frames = chain.map(at => {
      const key: number[] = [];
      for (let p = at + 2; rom[p] !== 0xff; p += 4) key.push(rom[p]!, rom[p + 1]!, rom[p + 2]!, rom[p + 3]!);
      const k = key.join(), old = seen.get(k);
      if (old !== undefined) return old;
      const parts = Array.from({ length: key.length / 4 }, (_, i) => { const a = key[4 * i]!; return { a, t: ((a & 1) << 8) | key[4 * i + 1]!, x: (key[4 * i + 2]! << 24) >> 24, y: (key[4 * i + 3]! << 24) >> 24, s: a & 16 ? 2 : 1 }; });
      const dx = parts.length ? Math.min(...parts.map(q => q.x)) : 0, dy = parts.length ? Math.min(...parts.map(q => q.y)) : 0;
      const w = Math.max(1, ...parts.map(q => q.x + 8 * q.s - dx)), h = Math.max(1, ...parts.map(q => q.y + 8 * q.s - dy)), px = new Uint8Array(w * h);
      // the first sprite of the list is in front
      for (const q of [...parts].reverse()) for (let ty = 0; ty < q.s; ty++) for (let tx = 0; tx < q.s; tx++) {
        const t = tiles ? (q.t + tx + 16 * ty) % tiles : 0, bits = decodeTile4bpp(chr, 32 * t);
        for (let i = 0; i < 64; i++) {
          const v = bits[i]!;
          if (!v) continue;
          let x = 8 * tx + (i & 7), y = 8 * ty + (i >> 3);
          if (q.a & 0x20) x = 8 * q.s - 1 - x;
          if (q.a & 0x40) y = 8 * q.s - 1 - y;
          px[(q.y - dy + y) * w + q.x - dx + x] = v + (q.a & 2 ? 16 : 0);
        }
      }
      seen.set(k, cells.length); cells.push({ w, h, dx, dy, px });
      return cells.length - 1;
    });
    const pack = shelfPack(cells.map((c, i) => ({ name: String(i), width: c.w, height: c.h })), 1024, 0), place = new Map(pack.frames.map(f => [Number(f.name), f])), px = new Uint8Array(pack.width * pack.height);
    cells.forEach((c, i) => { const f = place.get(i)!; for (let y = 0; y < c.h; y++) px.set(c.px.subarray(y * c.w, (y + 1) * c.w), (f.y + y) * pack.width + f.x); });
    sheets.push({ width: pack.width, height: pack.height, px });
    index.records.push({ period: rom[head]!, y: rom[head + 1]!, x: rom[head + 3]!, loop: Math.max(0, chain.indexOf(cur)), frames, cells: cells.map((c, i) => { const f = place.get(i)!; return [f.x, f.y, c.w, c.h, c.dx, c.dy]; }) });
  }
  return { index, sheets };
}

if (process.argv[1]?.endsWith('export-remake-monsters.ts')) {
  const path = process.argv[2];
  if (!path) { console.error('Usage: npx tsx tools/wizardry6/snes/export-remake-monsters.ts <path-to-sfc>'); process.exit(1); }
  const { index, sheets } = monsterArt(readBinary(path)), out = resolve('public/assets/wizardry6/snes/monsters');
  mkdirSync(out, { recursive: true });
  sheets.forEach((s, r) => {
    const rgba = new Uint8Array(4 * s.px.length);
    s.px.forEach((v, i) => { rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = v; rgba[4 * i + 3] = 255; });
    writePNG(resolve(out, `${r}.png`), rgba, s.width, s.height);
  });
  writeJson(resolve(out, 'index.json'), index);
  console.log(`${index.monsters.filter(Boolean).length} monsters, ${sheets.length} sheets, ${index.palettes.length} palettes -> public/assets/wizardry6/snes/monsters`);
}
