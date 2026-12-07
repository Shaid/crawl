/**
 * Data exports of the NES Might & Magic I to build/mm1-nes/ (gitignored): tables as JSON, a monster sheet with the
 * game's own font captions, decoded mazes, first-person views produced by the game's code, and a heuristic message dump.
 * Called from extract.ts. Retail text is written only under build/, never into tracked files.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { type NesRom, PRG_BANK, nesRgb } from './rom.ts';
import {
  readMonsters, readItems, readAreaRecords, readMaze, readSpellPages, readNameRun, NES_AREA_TO_DOS,
  CLASS_NAMES_AT, RACE_NAMES_AT, type NesAreaRecord,
} from './tables.ts';
import { readAreas, type Area } from './view.ts';
import { readPictures, renderPicture, MONSTER_TABLE, MONSTER_FULL_WIDTH_FROM_ID, type RgbaImage } from './pictures.ts';
import { runView, renderFrame, findViewSpots } from './firstperson.ts';
import { drawText, blit, newImage, fontSheet } from './font.ts';
import { nesChar, decodeNesMessage } from './text.ts';
import { diffMonsters, diffItems, diffMaze, readDosMonsters } from './dos-compare.ts';

const MM1_SLUGS = 'sorpigal portsmit algary dusk erliquin cave1 cave2 cave3 cave4 cave5 cave6 cave7 cave8 cave9 areaa1 areaa2 areaa3 areaa4 areab1 areab2 areab3 areab4 areac1 areac2 areac3 areac4 aread1 aread2 aread3 aread4 areae1 areae2 areae3 areae4 doom blackrn blackrs qvl1 qvl2 rwl1 rwl2 enf1 enf2 whitew dragad udrag1 udrag2 udrag3 demon alamar pp1 pp2 pp3 pp4 astral'.split(' ');

function save(path: string, img: RgbaImage): void {
  writePNG(path, img.data, img.width, img.height);
}

/** 16 x 16 maze picture, north up (row 0 of the data is south), 12 px per cell. */
export function renderMaze(maze: Uint8Array, cell = 12): RgbaImage {
  const W = 16 * cell + 1;
  const img = newImage(W, W, [24, 24, 32]);
  const px = (x: number, y: number, c: readonly [number, number, number]) => {
    if (x < 0 || y < 0 || x >= W || y >= W) return;
    const o = (y * W + x) * 4;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2];
  };
  const wallCol: Record<number, readonly [number, number, number]> = { 1: [230, 230, 230], 2: [90, 170, 255], 3: [255, 190, 60] };
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const vis = maze[y * 16 + x];
      const col = maze[256 + y * 16 + x];
      const sy = (15 - y) * cell;
      const sx = x * cell;
      if (col & 0x20) for (let i = 1; i < cell; i++) for (let j = 1; j < cell; j++) px(sx + i, sy + j, [10, 10, 14]);
      if (col & 0x80) for (let i = 4; i < cell - 3; i++) for (let j = 4; j < cell - 3; j++) px(sx + i, sy + j, [200, 40, 40]);
      const sides: Array<[number, (k: number) => [number, number]]> = [
        [(vis >> 6) & 3, (k) => [sx + k, sy]], // N edge on top
        [(vis >> 4) & 3, (k) => [sx + cell, sy + k]], // E
        [(vis >> 2) & 3, (k) => [sx + k, sy + cell]], // S
        [vis & 3, (k) => [sx, sy + k]], // W
      ];
      for (const [code, at] of sides) {
        if (code === 0) continue;
        for (let k = 0; k <= cell; k++) {
          const [X, Y] = at(k);
          px(X, Y, wallCol[code]);
        }
      }
    }
  }
  return img;
}

/** Heuristic message scan: a run of text codes ending in FF FF, at least 12 characters with a letter run. */
export function scanMessages(prg: Uint8Array, bank: number): Array<{ offset: number; text: string }> {
  const b = prg.subarray(bank * PRG_BANK, (bank + 1) * PRG_BANK);
  const out: Array<{ offset: number; text: string }> = [];
  let i = 0;
  while (i < b.length) {
    let j = i;
    while (j < b.length && (nesChar(b[j]) !== null || b[j] === 0xff) && !(b[j] === 0xff && b[j + 1] === 0xff)) j++;
    if (j + 1 < b.length && b[j] === 0xff && b[j + 1] === 0xff && j - i >= 12) {
      const m = decodeNesMessage(b, i);
      if (/[a-z]{3}/.test(m.text) || /[A-Z]{4}/.test(m.text)) out.push({ offset: i, text: m.text });
      i = j + 2;
    } else i = j + 1;
  }
  return out;
}

export function exportData(rom: NesRom, out: string, dosDir: string | null): void {
  const data = resolve(out, 'data');
  mkdirSync(data, { recursive: true });
  const monsters = readMonsters(rom);
  const items = readItems(rom);
  const records = readAreaRecords(rom);
  const areas = readAreas(rom);
  writeFileSync(resolve(data, 'monsters.json'), JSON.stringify(monsters, null, 1));
  writeFileSync(resolve(data, 'items.json'), JSON.stringify(items, null, 1));
  writeFileSync(resolve(data, 'areas.json'), JSON.stringify(records.map((r) => ({ ...r, dosScreen: NES_AREA_TO_DOS[r.index], dosSlug: MM1_SLUGS[NES_AREA_TO_DOS[r.index]] })), null, 1));
  writeFileSync(
    resolve(data, 'lists.json'),
    JSON.stringify({
      classes: readNameRun(rom, CLASS_NAMES_AT.bank, CLASS_NAMES_AT.offset, CLASS_NAMES_AT.count),
      races: readNameRun(rom, RACE_NAMES_AT.bank, RACE_NAMES_AT.offset, RACE_NAMES_AT.count),
      sorcererSpellPages: readSpellPages(rom, 'sorcerer'),
      clericSpellPages: readSpellPages(rom, 'cleric'),
    }, null, 1),
  );

  // Font sheet and monster sheet (picture + caption in the game's own font).
  mkdirSync(resolve(out, 'chr'), { recursive: true });
  save(resolve(out, 'chr', 'font.png'), fontSheet(rom, 3));
  const pics = readPictures(rom, MONSTER_TABLE, { fullWidthFromId: MONSTER_FULL_WIDTH_FROM_ID });
  const cols = 10;
  const cw = 136;
  const ch = 96 + 8 * 3 + 2;
  const used = monsters.slice(0, 195);
  const sheet = newImage(cols * cw, Math.ceil(used.length / cols) * ch, [20, 20, 28]);
  used.forEach((m, k) => {
    const p = pics[m.picture];
    const x = (k % cols) * cw;
    const y = Math.floor(k / cols) * ch;
    if (p) {
      const img = renderPicture(rom, p);
      const sc = img.width > 64 ? 1 : 1;
      blit(sheet, img, x + Math.floor((cw - img.width * sc) / 2), y, sc);
    }
    drawText(rom, sheet, x + 2, y + 98, `${m.id} P${m.picture}`, 0x28);
    drawText(rom, sheet, x + 2, y + 106, m.name.slice(0, 16), 0x30);
  });
  save(resolve(out, 'monster-table.png'), sheet);

  // Mazes + comparison with DOS.
  mkdirSync(resolve(out, 'maps'), { recursive: true });
  const mazeDiffs: Record<string, unknown> = {};
  const dosMaze = dosDir && existsSync(resolve(dosDir, 'MAZEDATA.DTA')) ? readFileSync(resolve(dosDir, 'MAZEDATA.DTA')) : null;
  for (const r of records) {
    const m = readMaze(rom, r);
    save(resolve(out, 'maps', `${String(r.index).padStart(2, '0')}-${MM1_SLUGS[NES_AREA_TO_DOS[r.index]]}.png`), renderMaze(m));
    if (dosMaze) {
      const d = NES_AREA_TO_DOS[r.index];
      mazeDiffs[r.index] = diffMaze(dosMaze.subarray(d * 512, d * 512 + 512), m);
    }
  }
  const compare: Record<string, unknown> = { mazeDiffs };
  if (dosDir && existsSync(resolve(dosDir, 'MM.EXE'))) {
    const exe = readFileSync(resolve(dosDir, 'MM.EXE'));
    compare.monsters = diffMonsters(monsters, readDosMonsters(exe)).filter((d) => d.fields.length || d.nesName !== d.dosName);
    compare.items = diffItems(items, exe).filter((d) => d.fields.length);
  }
  writeFileSync(resolve(data, 'compare-dos.json'), JSON.stringify(compare, null, 1));

  // First-person views produced by the game's code: one frame per area, plus one per wall type.
  mkdirSync(resolve(out, 'view'), { recursive: true });
  const spots = records.map((r) => findViewSpots(readMaze(rom, r)));
  const lab = 10;
  const vcols = 6;
  const sheetV = newImage(vcols * 258, Math.ceil(55 / vcols) * (96 + lab + 2), [20, 20, 28]);
  records.forEach((r, k) => {
    const sp = spots[k].find((s) => s.code === 1) ?? spots[k][0];
    const x = (k % vcols) * 258;
    const y = Math.floor(k / vcols) * (96 + lab + 2);
    if (sp) blit(sheetV, renderFrame(rom, areas[k], runView(rom, r, sp.x, sp.y, sp.facing)), x, y + lab);
    drawText(rom, sheetV, x + 1, y + 1, `${r.index} ${r.name.trim()}`.slice(0, 30), 0x30);
  });
  save(resolve(out, 'view', 'areas.png'), sheetV);
  // Wall types 0..14: one example area per type.
  const sheetT = newImage(5 * 258, 3 * (96 + lab + 2), [20, 20, 28]);
  for (let t = 0; t < 15; t++) {
    let done = false;
    for (let a = 0; a < 55 && !done; a++) {
      const rec: NesAreaRecord = records[a];
      for (const sp of spots[a]) {
        if (sp.code === 0 || rec.raw[0x45 + sp.code] !== t) continue;
        const x = (t % 5) * 258;
        const y = Math.floor(t / 5) * (96 + lab + 2);
        blit(sheetT, renderFrame(rom, areas[a], runView(rom, rec, sp.x, sp.y, sp.facing)), x, y + lab);
        drawText(rom, sheetT, x + 1, y + 1, `type ${t} area ${a} code ${sp.code}`, 0x30);
        done = true;
        break;
      }
    }
  }
  save(resolve(out, 'view', 'wall-types.png'), sheetT);

  // Message dump (heuristic scan of the event banks 0..10; text only under build/).
  mkdirSync(resolve(out, 'text'), { recursive: true });
  for (let b = 0; b <= 10; b++) {
    const msgs = scanMessages(rom.prg, b);
    writeFileSync(resolve(out, 'text', `bank-${String(b).padStart(2, '0')}.txt`), msgs.map((m) => `@${m.offset.toString(16)}\n${m.text}\n`).join('\n'));
  }
  void nesRgb;
}

export type { Area };
