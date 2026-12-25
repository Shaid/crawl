/**
 * The data the remake engine needs, from the user's files, into
 * public/assets/gatewaytothesavagefrontier/amiga/engine/game.json and
 * ../view/view.json (both gitignored): the script blocks, the monster, item and
 * string blocks as the containers hold them, and the pictures as colour indices.
 *
 * Usage: npx tsx tools/gatewaytothesavagefrontier/amiga/export-engine.ts [dataDir]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeGlibIndex, readBlock } from '../../shared/goldbox-glib.ts';
import { loadGlibFile } from '../../shared/goldbox-glib-codecs.ts';
import { glibLeaves } from '../../shared/goldbox-glib-catalog.ts';
import { decodeGlibImage, isGlibPaletteBlock, readGlibPalette } from '../../shared/goldbox-glib-image.ts';
import type { GameJson, PictureJson, Words } from '../remake/data.ts';
import { readPeriods, readSamples, readSongs, readTune, readWaves } from '../sound.ts';
import { readEnding } from './ending.ts';
import { exportViewData, hunkData } from './export-view.ts';

const b64 = (b: ArrayBufferView) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');

/**
 * The word lists: tables of pointers in the data hunk, one after the other from
 * A4-0x523E (classes 17, races 8, alignments 9, sexes 2, coins 7, states 9,
 * then the item words), each pointing into the code hunk.
 */
export function readWords(exe: Uint8Array): Words & { table: Uint8Array } {
  const d = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const w = (o: number) => d.getUint32(o);
  if (w(0) !== 0x3f3 || w(8) < 2) throw new Error('GateWay: not the game executable');
  const hunks: { at: number; length: number }[] = [];
  let o = 20 + 4 * w(8);
  while (o < exe.length && hunks.length < 2) {
    const kind = w(o) & 0x3fffffff;
    o += 4;
    if (kind === 0x3e9 || kind === 0x3ea) {
      const length = w(o) * 4;
      hunks.push({ at: o + 4, length });
      o += 4 + length;
    } else if (kind === 0x3ec) {
      while (w(o)) o += 8 + 4 * w(o);
      o += 4;
    } else if (kind !== 0x3f2 && kind !== 0x3eb) throw new Error(`GateWay: hunk block ${kind}`);
    else if (kind === 0x3eb) o += 4;
  }
  const [code, data] = hunks;
  let table = data.at + 0x7ffe - 0x523e;
  const list = (count: number) => Array.from({ length: count }, () => {
    let p = code.at + w(table);
    table += 4;
    let s = '';
    while (p < code.at + code.length && exe[p]) s += String.fromCharCode(exe[p++]);
    return s;
  });
  const words = { classes: list(17), races: list(8), alignments: list(9), sexes: list(2), coins: list(7), status: list(9), items: list(266) };
  // the spell names (A4-0x5A62) and the spell table (A4-0x58DE)
  table = data.at + 0x7ffe - 0x5a62;
  const spells = list(97);
  const at = data.at + 0x7ffe - 0x58de;
  return { ...words, spells, table: exe.slice(at, at + 16 * 101) };
}

export function buildGameJson(dataDir: string): GameJson {
  const file = (name: string) => readFileSync(resolve(dataDir, name));

  const scripts: Record<number, string> = {};
  const ecl = loadGlibFile(file('DiskC/ECL.glb'));
  for (const { id, blockIndex } of decodeGlibIndex(ecl.data, ecl.container)) scripts[id] = b64(readBlock(ecl.data, ecl.container.blocks[blockIndex]));

  const records = (name: string) => {
    const out: Record<string, string> = {};
    for (const leaf of glibLeaves(file(name)).leaves) out[leaf.path.join('/')] = b64(leaf.data);
    return out;
  };

  const pictures = (name: string) => {
    const out: Record<string, PictureJson> = {};
    let palette: number[][] | undefined;
    let key = '';
    for (const leaf of glibLeaves(file(name)).leaves) {
      const id = String(leaf.path[0]);
      if (id !== key) { key = id; palette = undefined; }
      if (isGlibPaletteBlock(leaf.data)) { palette = readGlibPalette(leaf.data); continue; }
      if (out[id] || leaf.data.length === 8 || ((leaf.data[0] << 8) | leaf.data[1]) > 512) continue;
      try {
        const g = decodeGlibImage(leaf.data);
        out[id] = { width: g.width, height: g.height, pixels: b64(g.pixels), ...(palette ? { palette } : {}) };
      } catch {
        // a block that is not an image
      }
    }
    return out;
  };

  const { table, ...words } = readWords(file('GateWay'));

  // image n of the frame set is leaf n (leaf 0 is its palette block)
  const frame = glibLeaves(file('DiskA/Always.tlb')).leaves;
  const tiles = new Uint8Array(49 * 64);
  for (let i = 1; i < 49; i++) tiles.set(new Uint8Array(decodeGlibImage(frame[i].data).pixels.buffer, 0, 64), i * 64);

  const [codeHunk, dataHunk] = hunkData(file('GateWay'));
  const sounds = {
    samples: readSamples(file('DiskA/Sounds.glb')).map((s) => ({ rate: s.rate, data: b64(s.data) })),
    waves: readWaves(dataHunk).map(b64), tune: readTune(codeHunk),
    songs: readSongs(file('DiskA/GateWay.slb')).map(b64), periods: readPeriods(dataHunk),
  };

  return {
    sounds,
    scripts,
    monsters: { cha: records('DiskB/MonCha.glb'), itm: records('DiskB/MonItm.glb'), spc: records('DiskB/MonSpc.glb') },
    items: records('DiskB/Item.glb'),
    itemTypes: b64(file('DiskA/Items.dat')),
    exeData: b64(hunkData(file('GateWay'))[1]),
    combat: {
      ground: { ...pictures('DiskB/DungCom.tlb'), ...Object.fromEntries(Object.entries(pictures('DiskB/WildCom.tlb')).map(([k, v]) => [String(Number(k) + 100), v])), ...Object.fromEntries(Object.entries(pictures('DiskB/RandCom.tlb')).map(([k, v]) => [String(Number(k) + 34), v])) },
      monsters: pictures('DiskB/Cpic.tlb'), heads: pictures('DiskB/CHead.tlb'), bodies: pictures('DiskB/CBody.tlb'),
    },
    strings: records('DiskA/Strings.glb'),
    words,
    ending: readEnding(file('GateWay')),
    spells: b64(table),
    screen: { tiles: b64(tiles), font: b64(file('DiskA/GateWay.fon')) },
    pictures: { pic: pictures('DiskB/Pic.tlb'), big: pictures('DiskC/BigPic.tlb'), head: pictures('DiskB/Head.tlb'), body: pictures('DiskB/Body.tlb') },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/ssi/GatewayToSavageFrontier/data');
  const assets = resolve('public/assets/gatewaytothesavagefrontier/amiga');
  mkdirSync(resolve(assets, 'engine'), { recursive: true });
  const game = buildGameJson(dataDir);
  writeFileSync(resolve(assets, 'engine/game.json'), JSON.stringify(game));
  exportViewData(dataDir, resolve(assets, 'view'));
  const n = (o: object) => Object.keys(o).length;
  console.log(`scripts ${n(game.scripts)}, monsters ${n(game.monsters.cha)}, item blocks ${n(game.items)}, strings ${n(game.strings)}, pictures ${n(game.pictures.pic)}/${n(game.pictures.big)}/${n(game.pictures.head)}/${n(game.pictures.body)}`);
}
