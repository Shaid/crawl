/** Structural checks on the user's files; skipped without data/. No game content is stated. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMazeSet, parsePic } from '../pictures.ts';
import { parseLevel, sectionTable } from '../maze.ts';
import { createHash } from 'node:crypto';
import { parseDosMessageIndex, parseMessageIndex, readDosMessage, readMessage } from '../messages.ts';
import { walkView } from '../walk.ts';
import { exeReader, levelType, readProgram } from '../program.ts';
import { slotAnchors, walkTables } from '../setup.ts';
import vectors from '../vectors/walk.json';
import { setFiles } from '../sets.ts';

const data = resolve(__dirname, '../../../data/wizardry7/gold');
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(data, n)));

describe.skipIf(!existsSync(resolve(data, 'SCENARIO.GLD')))('the user\'s files', () => {
  it('environment sets are tiled exactly by header, pieces and images', () => {
    for (const name of setFiles(readProgram(exeReader(read('WIZARD.EXE'))))) {
      const bytes = read(`${name}.VGA`);
      const set = parseMazeSet(bytes);
      let at = 4 + set.images.length * 6 + set.pieces.length * 5;
      for (const img of set.images) {
        expect(img.pixels.byteOffset - bytes.byteOffset).toBe(at);
        at += img.pixels.length;
      }
      expect(at).toBe(bytes.length);
    }
  });

  it('framed pictures end at the end of their file', () => {
    let decoded = 0;
    for (const name of readdirSync(data).filter((f) => /^MON\d\d\.PIC$/.test(f))) {
      const bytes = read(name);
      const frames = parsePic(bytes);
      if (!frames) continue;
      decoded++;
      expect(Math.max(...frames.map((f) => f.pixels.byteOffset - bytes.byteOffset + f.pixels.length))).toBe(bytes.length);
    }
    expect(decoded).toBe(78);
  });

  it('maze records have the size and value range the layout needs', () => {
    const table = sectionTable(read('MASTER.HDR'));
    const last = table[9]!;
    const scenario = read('SCENARIO.GLD');
    expect(last.offset + last.size * last.count).toBe(scenario.length);
    const maze = table[2]!;
    for (let i = 0; i < maze.count; i++) {
      const level = parseLevel(scenario.subarray(maze.offset + i * maze.size, maze.offset + (i + 1) * maze.size));
      expect(Math.max(...level.wallNorth, ...level.wallEast)).toBeLessThan(8);
    }
  });

  it('view draw lists equal the program\'s (hashes, walk_oracle.py)', () => {
    const scenario = read('SCENARIO.GLD');
    const table = sectionTable(read('MASTER.HDR'));
    const section = (i: number) => scenario.subarray(table[i]!.offset, table[i]!.offset + table[i]!.size * table[i]!.count);
    const exe = exeReader(read('WIZARD.EXE'));
    const tables = walkTables(exe);
    const program = readProgram(exe);
    let same = 0;
    for (const [level, x, y, facing, time, phase, rand, hash] of vectors.walk as Array<[number, number, number, number, number, number, number, string]>) {
      const maze = section(2).subarray(level * 2768, (level + 1) * 2768);
      let block = 0;
      while (!(x >= maze[0x490 + block]! && x < maze[0x490 + block]! + 8 && y >= maze[0x4a0 + block]! && y < maze[0x4a0 + block]! + 8)) block++;
      const kind = levelType(exe, level);
      const ops = walkView({
        level, ...kind, block, col: x - maze[0x490 + block]!, row: y - maze[0x4a0 + block]!, gx: x, gy: y, facing, time, phase,
        random: () => rand, maze, tables, program, anchors: slotAnchors(section(8), program.loads[kind.type]!.pics),
      });
      if (createHash('sha1').update(JSON.stringify(ops)).digest('hex').slice(0, 20) === hash) same++;
    }
    expect(same).toBe(vectors.walk.length);
  });

  it('messages equal the program\'s reader (one digest, msg_oracle.py)', () => {
    const runs = parseMessageIndex(read('MSG.HDR'));
    const text = read('MSG.GLD');
    const digest = createHash('sha1');
    let count = 0;
    for (const run of runs) {
      for (let n = run.first; n <= run.first + run.extra; n++) {
        const got = readMessage(runs, text, n)!;
        const buffer = new Uint8Array(600).fill(0xaa);
        buffer.set(got);
        buffer[got.length] = 0;
        digest.update(`${n}:${createHash('sha1').update(buffer).digest('hex').slice(0, 20)};`);
        count++;
      }
    }
    expect([count, digest.digest('hex')]).toEqual([vectors.messages.numbers, vectors.messages.digest]);
  });
});

const dos = resolve(__dirname, '../../../data/wizardry7/dos/DSAVANT');
describe.skipIf(!existsSync(resolve(data, 'MSG.HDR')) || !existsSync(resolve(dos, 'MSG.DBS')))('the DOS release\'s messages', () => {
  it('unpack to the Windows release\'s text', () => {
    const other = (n: string) => new Uint8Array(readFileSync(resolve(dos, n)));
    const runs = parseMessageIndex(read('MSG.HDR'));
    const text = read('MSG.GLD');
    const packed = parseDosMessageIndex(other('MSG.HDR'));
    const bits = other('MSG.DBS');
    const tree = other('MISC.HDR');
    let common = 0;
    let same = 0;
    for (const run of runs) {
      for (let n = run.first; n <= run.first + run.extra; n++) {
        const a = readDosMessage(packed, bits, tree, n);
        if (!a) continue;
        common++;
        if (Buffer.from(a).equals(Buffer.from(readMessage(runs, text, n)!))) same++;
      }
    }
    // two messages were worded differently between the releases
    expect([common, same]).toEqual([11018, 11016]);
  });
});
