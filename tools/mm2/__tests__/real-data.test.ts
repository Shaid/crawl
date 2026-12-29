/**
 * Real-data verification suite for the MM2 codecs.
 *
 * Runs ONLY when retail Amiga data is present at `data/mm2/amiga/data/` (the
 * repo's data dirs are gitignored, so this skips cleanly on a fresh clone).
 * These tests pin the codecs against the actual game files:
 *
 *   - every `.32` sheet and `.anm` in the data dir must decode without error
 *   - `51.anm` must reproduce the ground-truth Vairn/MM2 decode metadata
 *     (image-chunk offset, per-frame RLE consumption, sequences, prelude)
 *     and frame pixels, held as hashes
 *   - every `.dat` file must decode with the documented record counts
 *   - `roster.dat` record 0 is the retail "Sir Felgar"
 *   - `monsters.dat` record 212 (Cuisinart) HP 1000 / XP 20,000,000, and the
 *     FAQ cross-check rows reproduce
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeImage32 } from '../image32.ts';
import { parseAnm } from '../anm.ts';
import { decodeRoster, encodeRoster, ROSTER_FILE_SIZE } from '../roster.ts';
import { decodeMonsters } from '../monsters.ts';
import { decodeItems } from '../items.ts';
import { decodeSpellsDat } from '../spells.ts';
import { decodeStr } from '../str.ts';
import { decodeMap } from '../map.ts';
import { decodeAttrib } from '../attrib.ts';
import { decodeEventFile } from '../event.ts';
import { lzwDecompress } from '../pc-gfx.ts';

const DATA_DIR = resolve('data/mm2/amiga/data');

/** the game's values are compared as hashes, so that none of them is kept here */
const sha = (v: unknown) =>
  createHash('sha256').update(typeof v === 'string' || v instanceof Uint8Array ? v : JSON.stringify(v)).digest('hex');

const hasData = existsSync(DATA_DIR);

describe('MM2 real retail data', { skip: !hasData }, () => {
  it('all .32 sheets decode (except the documented XOR-obfuscated blobs)', () => {
    // globe.32 / disk.32 are copy-protection blobs, not image chunks (see
    // 55-graphics-formats-reference.md §3.3) — their names still end in .32.
    const NON_IMAGE = new Set(['globe.32', 'disk.32']);
    const sheets = readdirSync(DATA_DIR).filter((f) => f.endsWith('.32') && !NON_IMAGE.has(f));
    expect(sheets.length).toBeGreaterThan(0);
    for (const s of sheets) {
      expect(() => decodeImage32(readFileSync(resolve(DATA_DIR, s))), s).not.toThrow();
    }
  });

  it('all .anm files decode and compose', () => {
    const anms = readdirSync(DATA_DIR).filter((f) => f.endsWith('.anm'));
    expect(anms.length).toBeGreaterThan(0);
    for (const a of anms) {
      expect(() => parseAnm(readFileSync(resolve(DATA_DIR, a))), a).not.toThrow();
    }
  });

  // The hashes are of a decode that matched Vairn/MM2's own decoder plane for plane.
  it('51.anm decodes as the other decoder had it', () => {
    const data = readFileSync(resolve(DATA_DIR, '51.anm'));
    const anm = parseAnm(data);
    expect(sha([data.length, anm.imageChunkOffset, anm.image.depthOrMode, anm.image.consumed, anm.sequences,
      anm.tv.prelude.length, anm.image.frames.map((f) => [f.width, f.height])]))
      .toBe('74f13d14640af9a0b24f6ce362447bd171e30dae6c172a66da5a37ed75c728b3');
    expect(sha(Buffer.concat(anm.image.frames.map((f) => Buffer.from(f.indices)))))
      .toBe('57004dc069968934392fcaf377462b3361aaa5f50d6c10cad654b9b7d6b25f80');
  });

  it('items.dat is 256 records', () => {
    const items = decodeItems(readFileSync(resolve(DATA_DIR, 'items.dat')));
    expect(items.length).toBe(256);
    expect(sha(items[1].name)).toBe('00d5ecc57e3b054f616fc7a4ea01741d0520d2baaf93b3247f0a1541ee9e2bb6');
  });

  it('monsters.dat reproduces the FAQ HP/XP cross-check rows', () => {
    const monsters = decodeMonsters(readFileSync(resolve(DATA_DIR, 'monsters.dat')));
    expect(monsters.length).toBe(256);
    const byName = new Map(monsters.map((m) => [m.name, m]));
    // six rows that agree with the published tables (FAQ §3-8): name, hit points, experience
    const rows = ['Creepy Crawler', 'Giant Beetle', 'Zombie', 'Cuisinart', 'Mega Dragon', 'Devil King']
      .map((name) => [name, byName.get(name)?.hp, byName.get(name)?.xp]);
    expect(sha(rows)).toBe('65f50922a49da3e8eb213c2a375d17f8ae85ce570ff8c6f4154511596ccaac47');
  });

  it('roster.dat is 48 characters, record 0 as documented, round-trips', () => {
    const data = readFileSync(resolve(DATA_DIR, 'roster.dat'));
    expect(data.length).toBe(ROSTER_FILE_SIZE);
    const roster = decodeRoster(data);
    expect(roster.characters.length).toBe(48);
    const c = roster.characters[0]!;
    expect(sha([c.name, c.town, c.inParty, c.sex, c.alignment, c.race, c.charClass, c.stats, c.thievery, c.skills, c.age,
      c.armorClass, c.food, c.condition, c.endurance, c.spCurrent, c.hpCurrent, c.hpBase, c.hpMax, c.experience, c.gold,
      c.baseAlignment, c.baseStats, c.level, c.secondaryLevel, c.baseEndurance, c.scriptFlag, c.classQuestMask]))
      .toBe('78c891d4c6f201e85efbd4b7309729ff404431bad9db5dd051daddb49d314dfe');
    expect(Buffer.from(encodeRoster(roster)).equals(data)).toBe(true);
  });

  it('spells.dat is 96 records + 64 trailing bytes', () => {
    const spells = decodeSpellsDat(readFileSync(resolve(DATA_DIR, 'spells.dat')));
    expect(spells.records.length).toBe(96);
    expect(spells.trailing.length).toBe(64);
  });

  it('str.dat decodes to the documented text', () => {
    const text = decodeStr(readFileSync(resolve(DATA_DIR, 'str.dat')));
    expect(sha(text)).toBe('fa6c26a816fef2b76dcb6df50b6cb82dc4ec6f5f5589b3380ff70f5594eac865');
  });

  it('map.dat is 60 screens of 16x16', () => {
    const maps = decodeMap(readFileSync(resolve(DATA_DIR, 'map.dat')));
    expect(maps.length).toBe(60);
    expect(maps[0].cells.length).toBe(16);
    expect(maps[0].cells[0].length).toBe(16);
  });

  it('attrib.dat is 60 records, area 0 is Middlegate town', () => {
    const attrib = decodeAttrib(readFileSync(resolve(DATA_DIR, 'attrib.dat')));
    expect(attrib.length).toBe(60);
    expect(attrib[0].areaId).toBe(0);
    expect(attrib[0].mapCategory).toBe(1);
    expect(attrib[0].envType).toBe(0x11);
  });

  it('event.dat has 71 locations incl. the documented castle blobs', () => {
    const event = decodeEventFile(readFileSync(resolve(DATA_DIR, 'event.dat')));
    expect(event.locations.length).toBe(71);
    const kinds = event.locations.map((l) => l.kind);
    expect(kinds.filter((k) => k === 'standard').length).toBeGreaterThan(50);
    // Locations 63/65/68 are the documented no-terminator castle blobs.
    expect(event.locations[63].kind).toBe('castle-blob');
    expect(event.locations[65].kind).toBe('castle-blob');
    expect(event.locations[68].kind).toBe('castle-blob');
  });

  it('wall bit labels W,S,E,N: indoor screens pair E face with east neighbour W face (null control N/W)', () => {
    const maps = decodeMap(readFileSync(resolve(DATA_DIR, 'map.dat')));
    const attrib = decodeAttrib(readFileSync(resolve(DATA_DIR, 'attrib.dat')));
    const indoor = maps.filter((m) => attrib[m.index].surfaceFlag === 0 && m.index < 41);
    const score = (a: 'n' | 'e', b: 'w') => {
      let ok = 0, n = 0;
      for (const s of indoor) {
        for (let y = 0; y < 16; y++) {
          for (let x = 0; x < 15; x++) {
            const p = s.cells[y][x].visual[a], q = s.cells[y][x + 1].visual[b];
            if (p === 0 && q === 0) continue;
            n++;
            if ((p !== 0) === (q !== 0)) ok++;
          }
        }
      }
      return ok / n;
    };
    expect(indoor.length).toBeGreaterThan(20);
    expect(score('e', 'w')).toBeGreaterThan(0.99);
    expect(score('n', 'w')).toBeLessThan(0.6);
  });

  it('DOS MAP.DAT (60 x u16 offset table; per screen u32 size=512 + LZW) equals Amiga map.dat byte-exact', () => {
    const dosPath = resolve('data/mm2/dosega/MAP.DAT');
    if (!existsSync(dosPath)) return;
    const dos = readFileSync(dosPath);
    const ami = readFileSync(resolve(DATA_DIR, 'map.dat'));
    let exact = 0, wrong = 0;
    for (let s = 0; s < 60; s++) {
      const off = dos.readUInt16LE(s * 2);
      expect(dos.readUInt32LE(off)).toBe(512);
      const out = lzwDecompress(new Uint8Array(dos.subarray(off + 4)), 512);
      if (Buffer.from(out).equals(ami.subarray(s * 512, s * 512 + 512))) exact++;
      // null control: a different screen's Amiga bytes must NOT match
      if (Buffer.from(out).equals(ami.subarray(((s + 1) % 60) * 512, ((s + 1) % 60) * 512 + 512))) wrong++;
    }
    expect(exact).toBe(60);
    expect(wrong).toBe(0);
  });
});
