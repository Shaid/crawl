/**
 * What horrorsoft-world.ts makes of the user's files, as JSON for world.py.
 * npx tsx tools/shared/horrorsoft_oracle/ours.ts GAME OUTFILE
 * The file holds numbers only (no text), and belongs in a scratch folder: never commit it.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { unpackPkd } from '../horrorsoft-vga.ts';
import { loadWorld, readDatabase, readScriptFile, type HorrorsoftGame, type ItemProperty, type View } from '../horrorsoft-world.ts';

const [game, out] = process.argv.slice(2) as [HorrorsoftGame, string];
const folder = `data/${game}/amiga/data/`;
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(folder + name));
const scriptFiles = new Map(
  readdirSync(folder).filter((n) => /^(x?tables?\d\d|x?tbllist)$/i.test(n)).map((n) => [n, read(n)]),
);
const packed = read('gameamiga');
const database = game === 'waxworks' ? unpackPkd(packed) : packed;
const world = loadWorld(game, { program: read('runit'), database, scriptFiles });
const db = readDatabase(game, database, world.commandShapes);

/** A property as numbers, in the order world.py reads them. */
const words = (p: ItemProperty): number[] => {
  if (p.type === 1 && game !== 'elvira') return [1, p.word, ...p.states, ...p.exits];
  if (p.type === 4) return [4, ...p.exits];
  if (p.type === 5) return [5, p.script, p.width, p.height, p.levels, ...p.cells];
  if (p.type === 9) return [9, ...p.words];
  if (p.type === 8 || p.type === 255) return [p.type, p.item];
  return [p.type];
};
const plain = (v: View): unknown => ({
  picture: v.picture,
  vars: [...v.vars],
  bits: [...v.bits].sort((a, b) => a - b),
  slots: [...v.slots].map(([slot, s]) => [slot, s.item, s.parent, s.state & 0xffff]),
  figures: v.figures.map((f) => [f.number, f.window, f.x, f.y, f.palette]),
  unsure: v.unsure,
  endless: v.endless,
});
const mazes = world.gridMazes();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({
  shapes: world.commandShapes,
  firstRoom: world.firstRoom,
  items: [...db.items.values()].map((i) => [
    i.number, i.parent, i.child, i.next, i.noun, i.adjective, i.state & 0xffff, i.classes, i.properties.map(words),
  ]),
  scripts: [...db.scripts].map((s) => [s.number, s.lines.map((l) => [l.match, l.commands.map((c) => [c.op, ...c.args])])]),
  files: Object.fromEntries([...scriptFiles].filter(([n]) => !/list/i.test(n)).map(([n, b]) => [
    n, readScriptFile(game, n, b, world.commandShapes).map((s) => [s.number, s.lines.map((l) => l.commands.map((c) => [c.op, ...c.args]))]),
  ])),
  rooms: world.rooms().map((room) => [room, [0, 1, 2, 3].map((f) => plain(world.roomView(room, f)))]),
  mazes: mazes.map((m) => [m.item, m.cells.map((_, i) => [0, 1, 2, 3].map((f) => plain(world.mazeView(m.item, i + 1, f))))]),
}));
