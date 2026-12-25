/**
 * Play a list of steps from a state kept on disk, for tools: each step is a tick count and/or an input, with a
 * screenshot into build/cache/ishar-vm/. Not part of the game.
 *
 *   npx tsx tools/ishar/remake/script-play.ts --load NAME|boot [--save NAME] step...
 *   step: wait:N  click:XxY  rclick:XxY  key:CODE  type:TEXT  shot:LABEL  info
 *
 * Kept states hold the user's data and live under build/ (gitignored).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { makeEngine, type State, type World } from './engine.ts';
import { nodeInstall } from './node-install.ts';
import { play, INTRO_TO_GAME } from './drive.ts';

const OUT = resolve('build/cache/ishar-vm');

export function session() {
  const install = nodeInstall();
  const engine = makeEngine(install.scripts, { pacing: false });
  const files = { has: (n: string) => !!install.file(n), read: install.file, size: (n: string) => install.file(n)?.length };
  const world = engine.load(files, 'x') as World;
  return { engine, world, install };
}

export function shot(s: State, label: string): void {
  mkdirSync(OUT, { recursive: true });
  const png = new PNG({ width: 320, height: 200 });
  png.data = Buffer.from(s.machine.rgba());
  writeFileSync(resolve(OUT, `${label}.png`), PNG.sync.write(png));
}

export function run(s: State, step: string): void {
  const m = s.machine;
  const [kind, arg = ''] = step.split(/:(.*)/s);
  const wait = (n: number) => { for (let i = 0; i < n && !m.halted; i++) m.tick(); };
  if (kind === 'wait') wait(Number(arg));
  else if (kind === 'click' || kind === 'rclick') {
    const [x, y] = arg.split('x').map(Number) as [number, number];
    m.pointer(x, y, 0);
    wait(2);
    m.pointer(x, y, kind === 'click' ? 1 : 2);
    wait(6);
    m.pointer(x, y, 0);
    wait(30);
  } else if (kind === 'key') { m.tap(Number(arg)); wait(20); }
  else if (kind === 'type') { for (const c of arg) { m.tap(c.charCodeAt(0)); wait(12); } }
  else if (kind === 'shot') shot(s, arg);
  else if (kind === 'info') {
    console.log(`ticks ${m.ticks} frames ${m.frames} halted ${m.halted} waiting ${!!m.waiting} scripts ${m.vm.ram.r16(0xb506)} ` +
      `entities ${m.vm.ram.r16(0xb51a)} files ${JSON.stringify([...m.files].map(([k, v]) => [k, v.length]))} missing ${JSON.stringify([...m.missing])}`);
  } else throw new Error(`unknown step ${step}`);
}

function main(argv: string[]): void {
  const { engine, world } = session();
  let load = 'boot', save = '';
  const steps: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--load') load = argv[++i]!;
    else if (argv[i] === '--save') save = argv[++i]!;
    else steps.push(argv[i]!);
  }
  mkdirSync(OUT, { recursive: true });
  let s: State;
  if (load === 'boot') {
    s = engine.newGame(world, 1);
    play(s.machine, INTRO_TO_GAME.slice(0, 3), 9500);
  } else s = engine.restore(world, readFileSync(resolve(OUT, `${load}.state`)));
  for (const step of steps) run(s, step);
  if (save) writeFileSync(resolve(OUT, `${save}.state`), engine.save(s));
  run(s, 'info');
}

if (process.argv[1]?.endsWith('script-play.ts')) main(process.argv.slice(2));
