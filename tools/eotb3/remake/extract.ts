/**
 * `npm run eotb3:extract`: everything the remake reads, from the user's files into gitignored
 * public/assets/eotb3/dosvga/engine/: the class objects, every resource of EYE.RES as stored, the shipped saved
 * games and the text routines' ten colour codes out of INTERP.EXE. Nothing is read from data/ in play.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ResFile } from './res.ts';
import type { PackFile } from './pack.ts';
import { unpack } from '../../eotb/remake/extract.ts';

const DATA = 'data/eotb3/dosvga', OUT = 'public/assets/eotb3/dosvga/engine';
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

const res = ResFile.load(`${DATA}/EYE.RES`);
const resources = [...res.resources.values()];
const index: [number, number, number][] = [];
let at = 0;
for (const r of resources) { index.push([r.id, at, r.data.length]); at += r.data.length; }

/** data offset 0x110c of the program's second object (the codes `%0`..`%9`), found through its LE header */
function dataAt(exe: Buffer): Buffer {
  const le = exe.readUInt32LE(0x3c), pageSize = exe.readUInt32LE(le + 0x28), pages = exe.readUInt32LE(le + 0x80);
  const first = exe.readUInt32LE(le + exe.readUInt32LE(le + 0x40) + 24 + 12);
  return exe.subarray(pages + (first - 1) * pageSize);
}

/** the six names the party file is searched for, and the slots its items are asked by (both in the program's data) */
function transferTables(exe: Buffer): { names: string[]; slots: number[] } {
  const d = dataAt(exe);
  const names = [0x514, 0x520, 0x528, 0x530, 0x538, 0x540].map(o => d.toString('latin1', o, d.indexOf(0, o)));
  const slots: number[] = [];
  for (let o = 0xf1c; d.readUInt16LE(o) !== 0xffff; o += 2) slots.push(d.readUInt16LE(o));
  return { names, slots };
}

function colorCodes(exe: Buffer): Uint8Array {
  const le = exe.readUInt32LE(0x3c), pageSize = exe.readUInt32LE(le + 0x28), pages = exe.readUInt32LE(le + 0x80);
  const first = exe.readUInt32LE(le + exe.readUInt32LE(le + 0x40) + 24 + 12);
  return exe.subarray(pages + (first - 1) * pageSize + 0x110c, pages + (first - 1) * pageSize + 0x1116);
}

/** the character maker's load module, its MZ relocations applied for load segment 0x1000 */
function makerImage(exe: Buffer): { image: string; dataSegment: number } {
  const word = (o: number) => exe.readUInt16LE(o);
  const end = (word(4) - 1) * 512 + (word(2) || 512), header = word(8) * 16, image = Buffer.from(exe.subarray(header, end));
  for (let i = 0, at = word(24); i < word(6); i++, at += 4) {
    const target = word(at) + 16 * word(at + 2);
    image.writeUInt16LE((image.readUInt16LE(target) + 0x1000) & 0xffff, target);
  }
  // the startup code's first instruction loads the data segment
  return { image: b64(image), dataSegment: image.readUInt16LE(1) };
}

/** the maker's pictures, fonts and colours */
function makerArt(): PackFile['makerArt'] {
  const read = (n: string) => new Uint8Array(readFileSync(`${DATA}/CHARGEN/${n}`));
  return { back: b64(unpack(read('CHARGEN.CPS'))), parts: b64(unpack(read('CHARGENB.CPS'))), faces: b64(read('CHARPICS.BMP')), font: b64(read('FONT8.FNT')), small: b64(read('FONT6.FNT')), palette: b64(read('PALETTE.COL')) };
}

const pack: PackFile = {
  classes: res.classes().map(c => ({ ...c, code: b64(c.code) })),
  index,
  resources: b64(Buffer.concat(resources.map(r => r.data))),
  saves: Object.fromEntries(readdirSync(`${DATA}/SAVEGAME`).filter(n => /\.(BIN|TMP|DIR)$/i.test(n)).sort()
    .map(n => [n.toUpperCase(), b64(readFileSync(`${DATA}/SAVEGAME/${n}`))])),
  codes: b64(colorCodes(readFileSync(`${DATA}/INTERP.EXE`))),
  maker: { ...makerImage(readFileSync(`${DATA}/CHARGEN/CHGEN.EXE`)), items: b64(readFileSync(`${DATA}/CHARGEN/ITEM.DAT`)), types: b64(readFileSync(`${DATA}/CHARGEN/ITEMTYPE.DAT`)) },
  makerArt: makerArt(),
  transfer: transferTables(readFileSync(`${DATA}/INTERP.EXE`)),
};
// the menu's fourth line takes over the second game's party from TRANSFER.SAV: the user's own saved game of it, if there
const TRANSFER = 'data/eotb2/dosvga/EOBDATA0.SAV';
if (existsSync(TRANSFER)) pack.saves['TRANSFER.SAV'] = b64(readFileSync(TRANSFER));
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/game.json`, JSON.stringify(pack));
console.log(`${pack.classes.length} classes, ${index.length} resources, ${Object.keys(pack.saves).length} saved-game files -> ${OUT}/game.json`);
