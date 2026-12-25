/**
 * Whole frames of the game's own scripts, VM against original (needs the user's Ishar, the extracted scripts and
 * the Unicorn environment of tools/mm2/rules_oracle). Plays a fixed input script and compares sampled frames.
 *
 *   npx tsx tools/ishar/vm_oracle/lockstep.ts [--every N] [--from T] [--to T] [--null]
 *
 * --null flips one byte of the VM's result first: every frame must then be reported as differing.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { G } from '../vm/index.ts';
import { Machine } from '../remake/machine.ts';
import { nodeInstall } from '../remake/node-install.ts';
import { play, INTRO_TO_GAME } from '../remake/drive.ts';

const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? d : Number(process.argv[i + 1]);
};
const every = arg('--every', 250), from = arg('--from', 1), to = arg('--to', 10_400);
const nullControl = process.argv.includes('--null');
const dir = mkdtempSync(join(tmpdir(), 'ishar-lockstep-'));
const python = resolve('tools/mm2/rules_oracle/.venv/bin/python');
const tally = { compared: 0, equal: 0, skipped: 0, differing: [] as string[], blits: 0, changed: 0 };

class Compared extends Machine {
  sample = false;
  protected override frame(): void {
    if (!this.sample) return super.frame();
    this.sample = false;
    const calls: (string | number)[][] = [];
    const blit = this.screen.blit.bind(this.screen), fill = this.screen.fill.bind(this.screen);
    this.screen.blit = (r, elem) => { calls.push(['blit', elem]); blit(r, elem); };
    this.screen.fill = (...a) => { calls.push(['clearRect']); fill(...a); };
    const r = this.vm.ram;
    // beyond the script memory in use everything is zero
    const pre = this.memory.slice(0, 0x500000);
    const inputs = { mouseX: this.input.x, mouseY: this.input.y, mouseButtons: this.input.buttons, inkey: this.input.held };
    const registers = { d6: this.vm.d6, d7: this.vm.d7 };
    try { super.frame(); } finally { this.screen.blit = blit; this.screen.fill = fill; }
    const post = this.memory.slice(0, 0x500000);
    if (nullControl) post[G.tickCount + 0x10000]! ^= 1;
    writeFileSync(join(dir, 'pre.gz'), gzipSync(pre, { level: 1 }));
    writeFileSync(join(dir, 'post.gz'), gzipSync(post, { level: 1 }));
    writeFileSync(join(dir, 'frame.json'), JSON.stringify({ calls, inputs, ...registers }));
    const v = JSON.parse(execFileSync(python, [resolve('tools/ishar/vm_oracle/lockstep.py'), dir]).toString()) as
      { end: string; callsEqual?: boolean; differ?: number; calls?: number; changed?: number; at?: string[]; firstCall?: unknown };
    void r;
    if (v.end !== 'done') { tally.skipped++; console.log(`tick ${this.ticks}: not compared (${v.end})`); return; }
    tally.compared++;
    tally.blits += v.calls ?? 0;
    tally.changed += v.changed ?? 0;
    if (v.callsEqual && v.differ === 0) tally.equal++;
    else tally.differing.push(`tick ${this.ticks}: ${v.differ} bytes ${v.at?.join()} calls ${JSON.stringify(v.firstCall ?? 'equal')}`);
  }
}

const m = new Compared(nodeInstall());
try {
  play(m, INTRO_TO_GAME, to, () => { if (m.ticks >= from && m.ticks % every === 0) m.sample = true; });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`frames compared ${tally.compared}, identical ${tally.equal}, not compared ${tally.skipped}; ` +
  `${tally.blits} draw calls, ${tally.changed} bytes changed by the compared frames; halted: ${m.halted}`);
for (const d of tally.differing.slice(0, 8)) console.log(d);
