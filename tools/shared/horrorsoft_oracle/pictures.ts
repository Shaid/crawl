/**
 * Unpacked zone files, and what horrorsoft-picture-script.ts makes of them, for picture.py.
 * npx tsx tools/shared/horrorsoft_oracle/pictures.ts GAME OUTFOLDER
 * The folder then holds the games' own data: scratch only, never commit it.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { composePicture, readPictureFile, secondFileZone, type PictureEnv, type PictureFile } from '../horrorsoft-picture-script.ts';
import { discoverZones, unpackPkd } from '../horrorsoft-vga.ts';
import { loadWorld, type HorrorsoftGame, type View } from '../horrorsoft-world.ts';

const [game, out] = process.argv.slice(2) as [HorrorsoftGame, string];
const folder = `data/${game}/amiga/data/`;
const names = readdirSync(folder);
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(folder + name));
mkdirSync(out, { recursive: true });

const zones = new Map<number, { first: PictureFile; second?: Uint8Array }>();
for (const z of discoverZones(names, game === 'waxworks' ? 'waxworks' : 'elvira')) {
  if (!z.type1) continue;
  const first = unpackPkd(read(z.type1));
  const second = z.type2 ? unpackPkd(read(z.type2)) : undefined;
  zones.set(z.zone, { first: readPictureFile(game, first), second });
  writeFileSync(`${out}/${z.zone}.1`, first);
  if (second) writeFileSync(`${out}/${z.zone}.2`, second);
}
const zone: PictureEnv['zone'] = (n) => {
  const own = zones.get(n);
  const second = own?.second ?? zones.get(secondFileZone(game, n, own?.second !== undefined))?.second;
  return own && second ? { first: own.first, second } : undefined;
};

const scriptFiles = new Map(names.filter((n) => /^(x?tables?\d\d|x?tbllist)$/i.test(n)).map((n) => [n, read(n)]));
const packed = read('gameamiga');
const world = loadWorld(game, {
  program: read('runit'), database: game === 'waxworks' ? unpackPkd(packed) : packed, scriptFiles,
});

const jobs = new Map<string, unknown>();
function add(picture: number, env: Partial<View>, from: string): void {
  const c = composePicture(picture, { zone, ...env });
  const key = `${picture} ${JSON.stringify([...c.reads])}`;
  if (jobs.has(key)) return;
  jobs.set(key, {
    picture, from,
    vars: [...(env.vars ?? [])], bits: [...(env.bits ?? [])], room: env.room ?? 0,
    slots: [...(env.slots ?? [])].map(([slot, s]) => [slot, s.item, s.parent, s.state & 0xffff]),
    sha: createHash('sha256').update(c.indices).digest('hex'),
    // Colours as the Amiga's 0RGB words.
    palette: c.palette.map((p) => ((p.r / 17) << 8) | ((p.g / 17) << 4) | (p.b / 17)),
    unmodelled: c.unmodelled,
  });
}
for (const room of world.rooms()) {
  for (let f = 0; f < 4; f++) {
    const v = world.roomView(room, f);
    if (v.picture !== null) add(v.picture, v, 'room');
  }
}
for (const m of world.gridMazes()) {
  m.cells.forEach((_, i) => {
    for (let f = 0; f < 4; f++) {
      const v = world.mazeView(m.item, i + 1, f);
      if (v.picture !== null) add(v.picture, v, 'maze');
    }
  });
}
for (const [n, z] of zones) for (const p of z.first.pictures) if (zone(n)) add(p.number, { room: 1 }, 'script');
writeFileSync(`${out}/jobs.json`, JSON.stringify({
  zones: [...zones.keys()].map((n) => [n, secondFileZone(game, n, zones.get(n)?.second !== undefined)]),
  jobs: [...jobs.values()],
}));
