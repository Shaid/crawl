/**
 * Whole passes of the game's own scripts, VM against original (needs the user's Ishar, the extracted scripts and
 * the Unicorn environment of tools/mm2/rules_oracle). Plays a step list (tools/ishar/remake/script-play.ts) from
 * the start of the game or from a kept state and compares sampled passes.
 *
 *   npx tsx tools/ishar/vm_oracle/lockstep.ts [--every N] [--from T] [--to T] [--load NAME] [--save NAME] [--null] step...
 *
 * Without steps it plays the built-in route through the intro up to tick --to. --null flips one byte of the VM's
 * result first: every pass must then be reported as differing.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { G, type Mem } from '../vm/index.ts';
import { Machine } from '../remake/machine.ts';
import { DATA, nodeInstall } from '../remake/node-install.ts';
import { play, INTRO_TO_GAME } from '../remake/drive.ts';
import { run, session } from '../remake/script-play.ts';

const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? d : Number(process.argv[i + 1]);
};
const every = arg('--every', 250), from = arg('--from', 1), to = arg('--to', 10_400);
const nullControl = process.argv.includes('--null');
let next = 0;
const dir = mkdtempSync(join(tmpdir(), 'ishar-lockstep-'));
const python = resolve('tools/mm2/rules_oracle/.venv/bin/python');
const tally = { compared: 0, equal: 0, loads: 0, skipped: 0, differing: [] as string[], blits: 0, changed: 0 };

/**
 * Where a frame that loads a script may differ: the unpacker's and loader's work areas (its bit-width table, the
 * open-file variables, the header buffer, the three string buffers the file name is built in) and the last bytes of
 * each loaded script (past the end of the packed data, undefined in the original) with up to 4 bytes behind it.
 */
function scratch(m: Machine, lengths: Map<number, number[]>): [number, number][] {
  const r = m.vm.ram, table = r.r32(G.scriptTable);
  const out: [number, number][] = [[0xa5c8, 0xa5d0], [0xb4e4, 0xb4f4], [0xee8c, 0xee92], [G.str1, G.str3 + 0x100]];
  for (let i = 0; i < r.r16(G.scriptCount); i++) {
    const at = r.r32(table + i * 4);
    for (const n of lengths.get(r.r16(at)) ?? []) out.push([at + n - 8, at + n + 4]);
  }
  return out;
}

const lengths = new Map<number, number[]>();
for (const s of Object.values(nodeInstall().scripts)) {
  const d = Buffer.from(s.data, 'base64');
  lengths.set(d.readUInt16BE(0), [...(lengths.get(d.readUInt16BE(0)) ?? []), d.length]);
}

function watch(m: Machine): void {
  let calls: (string | number)[][] | null = null;
  let inputs: Record<string, number[]> = {};
  const blit = m.screen.blit.bind(m.screen), fill = m.screen.fill.bind(m.screen);
  m.screen.blit = (r, elem) => { calls?.push(['blit', elem]); blit(r, elem); };
  m.screen.fill = (...a) => { calls?.push(['clearRect']); fill(...a); };
  const host = m.vm.host, query = host.query.bind(host);
  host.query = (name, ...args) => {
    const v = query(name, ...args);
    if (calls) (inputs[name] ??= []).push(v);
    return v;
  };
  m.around = pass => {
    if (m.ticks < from || m.ticks < next) return pass();
    // beyond the script memory in use everything is zero
    const pre = m.memory.slice(0, 0x500000);
    const files = Object.fromEntries([...m.files].map(([k, v]) => [k, Buffer.from(v).toString('base64')]));
    const open = m.openFile();
    const registers = { d6: m.vm.d6, d7: m.vm.d7 };
    calls = [];
    inputs = {};
    const trace: number[] = [];
    if (process.env.OPS) {
      const vm = m.vm, step = vm.stepOp.bind(vm);
      vm.stepOp = () => { trace.push(vm.a3); step(); };
    }
    const watched = process.env.WATCH?.split(',').map(a => parseInt(a, 16)) ?? [];
    if (watched.length) {
      const store = m.vm.ram.store as Mem, set = store.set.bind(store);
      store.set = (a, v) => { if (watched.includes(a)) console.log(`vm write ${a.toString(16)}=${v.toString(16)} a3 ${m.vm.a3.toString(16)}`); set(a, v); };
    }
    try {
      pass();   // a pass that waits for input throws and is not compared
    } catch (e) {
      calls = null;
      throw e;
    }
    const post = m.memory.slice(0, 0x500000);
    next = m.ticks + every;
    if (nullControl) post[G.tickCount + 0x10000]! ^= 1;
    writeFileSync(join(dir, 'pre.gz'), gzipSync(pre, { level: 1 }));
    writeFileSync(join(dir, 'post.gz'), gzipSync(post, { level: 1 }));
    writeFileSync(join(dir, 'frame.json'), JSON.stringify({ calls, inputs, ...registers, dir: DATA, files,
      scratch: scratch(m, lengths),
      open: open && { name: open.name, at: open.at, data: Buffer.from(open.data).toString('base64') } }));
    calls = null;
    const v = JSON.parse(execFileSync(python, [resolve('tools/ishar/vm_oracle/lockstep.py'), dir]).toString()) as
      { end: string; callsEqual?: boolean; differ?: number; calls?: number; changed?: number; where?: string[];
        firstCall?: unknown; fileCalls?: number };
    if (process.env.OPS) {
      const theirs = readFileSync(join(dir, 'ops.txt'), 'utf8').split(' ').map(x => parseInt(x, 16));
      const i = trace.findIndex((a, k) => a !== theirs[k]);
      console.log(`instructions VM ${trace.length} original ${theirs.length}; first difference at ${i}: ` + (i < 0 ? '-' :
        `VM ${trace.slice(i - 4, i + 2).map(a => `${a.toString(16)}:${m.memory[a]!.toString(16)}`).join(' ')} original ${theirs.slice(i - 4, i + 2).map(a => a.toString(16)).join(' ')}`));
    }
    if (v.end !== 'done') { tally.skipped++; console.log(`tick ${m.ticks}: not compared (${v.end})`); return; }
    tally.compared++;
    tally.blits += v.calls ?? 0;
    tally.changed += v.changed ?? 0;
    if (v.fileCalls) tally.loads++;
    if (v.callsEqual && v.differ === 0) tally.equal++;
    else tally.differing.push(`tick ${m.ticks}: ${v.differ} bytes ${v.where?.join(' ')} calls ${JSON.stringify(v.firstCall ?? 'equal')}`);
  };
}

const argv = process.argv.slice(2);
const steps: string[] = [];
let load = '', save = '';
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--load') load = argv[++i]!;
  else if (argv[i] === '--save') save = argv[++i]!;
  else if (argv[i] === '--null') continue;
  else if (argv[i]!.startsWith('--')) i++;
  else steps.push(argv[i]!);
}

const { engine, world, install } = session();
const state = load
  ? engine.restore(world, readFileSync(resolve('build/cache/ishar-vm', `${load}.state`)))
  : engine.newGame(world, 1);
const m = state.machine;
void install;
watch(m);
try {
  if (!load) play(m, INTRO_TO_GAME, steps.length ? 9500 : to);
  for (const step of steps) run(state, step);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (save) writeFileSync(resolve('build/cache/ishar-vm', `${save}.state`), engine.save(state));
console.log(`passes compared ${tally.compared}, identical ${tally.equal} (${tally.loads} of the compared use files and are equal ` +
  `apart from load scratch at most), not compared ${tally.skipped}; ` +
  `${tally.blits} draw calls, ${tally.changed} bytes changed by the compared passes; halted: ${m.halted}`);
for (const d of tally.differing.slice(0, 8)) console.log(d);
