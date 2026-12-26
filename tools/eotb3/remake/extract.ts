/**
 * `npm run eotb3:extract`: everything the remake reads, from the user's files into gitignored
 * public/assets/eotb3/dosvga/engine/: the class objects, every resource of EYE.RES as stored, the shipped saved
 * games and the text routines' ten colour codes out of INTERP.EXE. Nothing is read from data/ in play.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ResFile } from './res.ts';
import type { PackFile } from './pack.ts';

const DATA = 'data/eotb3/dosvga', OUT = 'public/assets/eotb3/dosvga/engine';
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

const res = ResFile.load(`${DATA}/EYE.RES`);
const resources = [...res.resources.values()];
const index: [number, number, number][] = [];
let at = 0;
for (const r of resources) { index.push([r.id, at, r.data.length]); at += r.data.length; }

/** data offset 0x110c of the program's second object (the codes `%0`..`%9`), found through its LE header */
function colorCodes(exe: Buffer): Uint8Array {
  const le = exe.readUInt32LE(0x3c), pageSize = exe.readUInt32LE(le + 0x28), pages = exe.readUInt32LE(le + 0x80);
  const first = exe.readUInt32LE(le + exe.readUInt32LE(le + 0x40) + 24 + 12);
  return exe.subarray(pages + (first - 1) * pageSize + 0x110c, pages + (first - 1) * pageSize + 0x1116);
}

const pack: PackFile = {
  classes: res.classes().map(c => ({ ...c, code: b64(c.code) })),
  index,
  resources: b64(Buffer.concat(resources.map(r => r.data))),
  saves: Object.fromEntries(readdirSync(`${DATA}/SAVEGAME`).filter(n => /\.(BIN|TMP|DIR)$/i.test(n)).sort()
    .map(n => [n.toUpperCase(), b64(readFileSync(`${DATA}/SAVEGAME/${n}`))])),
  codes: b64(colorCodes(readFileSync(`${DATA}/INTERP.EXE`))),
};
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/game.json`, JSON.stringify(pack));
console.log(`${pack.classes.length} classes, ${index.length} resources, ${Object.keys(pack.saves).length} saved-game files -> ${OUT}/game.json`);
