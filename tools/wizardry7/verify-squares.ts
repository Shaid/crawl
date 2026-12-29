#!/usr/bin/env npx tsx
/**
 * Compare squares.ts with the game's own routines.
 *
 *   <venv>/bin/python tools/wizardry7/oracle/squares_oracle.py retail build/wizardry7/squares.json
 *   <venv>/bin/python tools/wizardry7/oracle/squares_oracle.py synthetic build/wizardry7/squares-synth.json
 *   npx tsx tools/wizardry7/verify-squares.ts [--write-vectors]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sectionTable } from './maze.ts';
import { exeReader, levelType, readProgram } from './program.ts';
import { readSquareProgram } from './squares-program.ts';
import { freshWorld, madeUpSpec, recordPlaces, replay, sha, unpack, type Case } from './squares-replay.ts';
import type { PartyState, Ctx } from './squares.ts';

const data = resolve('data/wizardry7/gold');
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(data, name)));
const exe = exeReader(file('WIZARD.EXE'));
const program = readSquareProgram(exe);
const sections = sectionTable(file('MASTER.HDR'));
const scenario = file('SCENARIO.GLD');
const record = (section: number, i: number): Uint8Array => {
  const s = sections[section]!;
  return scenario.subarray(s.offset + i * s.size, s.offset + (i + 1) * s.size);
};
readProgram(exe);
const typeOf = (level: number): number => levelType(exe, level).type;

type Run = ['square' | 'step', number | null, Case];
const tally = new Map<string, [number, number]>();
function count(name: string, ok: boolean): void {
  const t = tally.get(name) ?? [0, 0];
  t[0] += ok ? 1 : 0;
  t[1] += 1;
  tally.set(name, t);
}

/** Deliberately wrong variants: each must disagree with the program somewhere. */
const controls: Record<string, (s: PartyState, ctx: Ctx) => void> = {
  'other facing': (s) => { s.facing = (s.facing + 1) & 3; },
  'no flags': (s) => { s.flags.fill(0); },
  'twelve hours later': (s) => { s.time += 720; },
  'no hazard planes': (_s, ctx) => { ctx.program = { ...ctx.program, hazards: { first: [], second: [], third: [], thirdPast: 0 } }; },
};

const retail = JSON.parse(readFileSync(resolve('build/wizardry7/squares.json'), 'utf8')) as
  { cases: Array<[number, 'square' | 'step', number | null, Case, string]>; failed: number };
const world = (): ReturnType<typeof freshWorld> => freshWorld((n) => ({ maze: record(2, n), spec: record(3, n) }));
const run = ([kind, rel, c]: Run, mutate?: (s: PartyState, ctx: Ctx) => void): string =>
  sha(JSON.stringify(replay(program, world(), typeOf, kind, rel, c, mutate)));

const wrong: string[] = [];
for (const [level, kind, rel, c, want] of retail.cases) {
  const got = run([kind, rel, c]) === want;
  count(`retail ${kind}`, got);
  if (!got && wrong.length < 10) wrong.push(JSON.stringify({ level, kind, rel, c }));
}
for (const [name, mutate] of Object.entries(controls)) {
  for (let i = 0; i < retail.cases.length; i += 3) {
    const [, kind, rel, c, want] = retail.cases[i]!;
    count(`control ${name}`, run([kind, rel, c], mutate) === want);
  }
}

const synth = JSON.parse(readFileSync(resolve('build/wizardry7/squares-synth.json'), 'utf8')) as {
  worlds: Array<Record<string, [string, string]>>;
  cases: Array<[number, 'square' | 'step', number | null, Case, unknown[]]>;
  failed: number;
};
const kept: unknown[] = [];
for (const [w, kind, rel, c, want] of synth.cases) {
  const levels = synth.worlds[w]!;
  const made = freshWorld((n) => ({ maze: unpack(levels[n]![0]), spec: madeUpSpec(unpack(levels[n]![1]), program.leaveLevel) }));
  const got = JSON.stringify(replay(program, made, typeOf, kind, rel, c));
  const ok = got === JSON.stringify(want);
  count(`made-up ${kind}`, ok);
  if (!ok && wrong.length < 10) wrong.push(`w${w} ${kind} ${rel} ${JSON.stringify(c)}\n got ${got}\nwant ${JSON.stringify(want)}`);
  kept.push([w, kind, rel, c, sha(JSON.stringify(want))]);
}

for (const [name, [ok, n]] of tally) console.log(`${name}: ${ok} / ${n} equal`);
console.log(`without verdict: ${retail.failed} retail, ${synth.failed} made-up`);
if (wrong.length) console.log(wrong.join('\n'));
if (process.argv.includes('--write-vectors') && !wrong.length) {
  // A sample of the user's squares as hashes, and the made-up worlds with their result hashes.
  // A record's square is written as its number among the level's record squares, not as a place.
  const sample = retail.cases.filter((_, i) => i % 40 === 0).map(([level, kind, rel, c, hash]) => {
    if (kind === 'step') return [level, kind, rel, c, hash];
    const place = recordPlaces(record(3, level)).findIndex(([b, col, row]) => b === c.block && col === c.col && row === c.row);
    const { block: _b, col: _c, row: _r, ...rest } = c;
    return [level, kind, rel, { ...rest, place }, hash];
  });
  writeFileSync(
    resolve('tools/wizardry7/vectors/squares.json'),
    JSON.stringify({ retail: sample, worlds: synth.worlds, synthetic: kept }) + '\n',
  );
}
