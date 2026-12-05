/**
 * m1m2 probe (docs/mm1-on-mm2/design.md sections 1, 3, 4): numbers only, read from the user's own files, nothing written.
 *   (a) MM2 screen slots: the area type of every screen index 0..59 from the executable's seven ranges (rules10 `areaType`)
 *   (b) MM2 retail event.dat: record sizes, handlers per location, the sound ids of opcode 0x0D (free ids for extension calls)
 *   (c) MM1 overlays: table entries, data-segment size, text bytes (estimate), the event-record size a translation would need
 *   (d) monsters: MM1 band (index >> 4) vs MM2 tier (index >> 4) medians, and how well MM2's packed codes can hold MM1 values
 * usage: npx tsx tools/mm1-on-mm2/probes/world-probe.ts data/mm1/dosega data/mm2/amiga/data
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { dataImage, DATA_BASE } from '../../mm2/remake/image.ts';
import { areaType } from '../../mm2/rules10.ts';
import { decodeEventFile } from '../../mm2/event.ts';
import { disassembleEventLocationScript } from '../../mm2/event-vm.ts';
import { decodeMonsters, decodeMonsterHp, decodeMonsterXp, decodeMonsterStat } from '../../mm2/monsters.ts';
import { parseOvr, tableLayout, OVR_DATA } from '../../mm1/ovr.ts';
import type { Mem } from '../../mm2/rules-mem.ts';

const [mm1Dir, mm2Dir] = process.argv.slice(2);
const rd = (d: string, n: string) => new Uint8Array(readFileSync(join(d, n)));

// (a)
const img = dataImage(rd(mm2Dir, 'mm2'));
const mem: Mem = { r8: a => img[a - DATA_BASE], r16: a => (img[a - DATA_BASE] << 8) | img[a - DATA_BASE + 1], r32: () => 0, w8() {}, w16() {}, w32() {} };
const types: number[] = []; for (let s = 0; s < 60; s++) types.push(areaType(mem, s));
const runs: string[] = []; let st = 0;
for (let s = 1; s <= 60; s++) if (s === 60 || types[s] !== types[st]) { runs.push(`${st}-${s - 1}:t${types[st]}`); st = s; }
console.log('(a) MM2 area type by screen:', runs.join(' '));

// (b)
const ev = decodeEventFile(rd(mm2Dir, 'event.dat'));
const std = ev.locations.filter(l => l.id < 60);
const lens = std.map(l => l.header.length).sort((a, b) => a - b);
const handlers = std.map(l => l.triplets.length ? Math.max(...l.triplets.map(t => t.handlerId)) + 1 : 0);
const trip = std.map(l => l.triplets.length);
const sounds = new Set<number>();
const opUse = new Map<number, number>();
for (const l of std) for (const seg of disassembleEventLocationScript(l.script)) for (const ins of seg.instructions) {
  opUse.set(ins.opcode, (opUse.get(ins.opcode) ?? 0) + 1);
  if (ins.opcode === 0x0d) sounds.add(ins.operands[0]);
}
console.log('(b) MM2 event.dat locations 0..59: record bytes min/median/max', lens[0], lens[lens.length >> 1], lens[lens.length - 1], '(buffer 2220);',
  'handlers max', Math.max(...handlers), 'triplets max', Math.max(...trip), 'total triplets', trip.reduce((a, b) => a + b, 0),
  '; sound ids used', [...sounds].sort((a, b) => a - b).join(','));
console.log('    opcodes used (op:count)', [...opUse].sort((a, b) => a[0] - b[0]).map(([o, c]) => `${o.toString(16)}:${c}`).join(' '));
rest();

function rest() {
  // (c)
  const files = readdirSync(mm1Dir).filter(f => f.toUpperCase().endsWith('.OVR') && f.toUpperCase() !== 'DEMON.OVR').sort();
  const rows: { n: string; entries: number; dsz: number; text: number; est: number }[] = [];
  for (const f of files) {
    const o = parseOvr(f, rd(mm1Dir, f));
    const lay = tableLayout(o); if (!lay) continue;
    const count = o.data[lay.countAddr - OVR_DATA];
    const tabEnd = lay.handlers - OVR_DATA + 2 * count;
    // text estimate: NUL-terminated runs of >= 4 printable / CR / LF bytes after the dispatcher tables
    let text = 0, run = 0;
    for (let i = tabEnd; i < o.data.length; i++) {
      const b = o.data[i] & 0x7f;
      if (o.data[i] === 0) { if (run >= 4) text += run + 1; run = 0; } else if ((b >= 0x20 && b < 0x7f) || b === 13 || b === 10) run++; else run = 0;
    }
    // record = triplets (3 B each + 3) + string word (2) + scripts (estimate: 27 B per handler) + strings (CRLF -> '@', 0xFF ends)
    const est = 3 * count + 3 + 2 + 27 * count + text;   // 27 B a handler = twice MM2's retail mean (13.3, printed below)
    rows.push({ n: f, entries: count, dsz: o.data.length, text, est });
  }
  const tx = rows.map(r => r.text).sort((a, b) => a - b), es = rows.map(r => r.est).sort((a, b) => a - b);
  console.log('(c) MM1 overlays', rows.length, '; entries max', Math.max(...rows.map(r => r.entries)), '; text bytes min/median/max', tx[0], tx[tx.length >> 1], tx[tx.length - 1],
    '; est. record bytes median/max', es[es.length >> 1], es[es.length - 1], '; over 2220:', rows.filter(r => r.est > 2220).length, '; text alone over 2220:', rows.filter(r => r.text > 2220).length);
  const mean = std.reduce((a, l) => a + l.script.length, 0) / Math.max(1, handlers.reduce((a, h) => a + h, 0));
  console.log('    MM2 retail script bytes per handler (mean)', mean.toFixed(1));

  // (d)
  const exe = rd(mm1Dir, 'MM.EXE');
  const M1 = 0x1b312;
  const m1 = Array.from({ length: 195 }, (_, i) => { const o = M1 + 32 * i; return { band: i >> 4, count: exe[o + 0x0f], hp: exe[o + 0x11], ac: exe[o + 0x12], dmg: exe[o + 0x13], att: exe[o + 0x14], spd: exe[o + 0x15], xp: exe[o + 0x16] | (exe[o + 0x17] << 8) }; });
  const m2 = decodeMonsters(rd(mm2Dir, 'monsters.dat')).map((r, i) => ({ band: i >> 4, hp: r.hp, ac: r.ac, dmg: r.damage, spd: r.initiative, xp: r.xp }));
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
  const line = (lab: string, rs: { band: number; [k: string]: number }[], k: string) => {
    const out: string[] = []; for (let b = 0; b < 16; b++) { const v = rs.filter(r => r.band === b).map(r => r[k]); if (v.length) out.push(String(med(v))); }
    console.log(`    ${lab} ${k} median by band:`, out.join(' '));
  };
  console.log('(d) monsters: MM1 195 records (bands 0..12), MM2 256 (tiers 0..15)');
  for (const k of ['hp', 'ac', 'dmg', 'spd', 'xp']) { line('MM1', m1, k); line('MM2', m2, k); }
  console.log('    MM1 attacks median by band:', Array.from({ length: 13 }, (_, b) => med(m1.filter(r => r.band === b).map(r => r.att))).join(' '));
  // encodability: nearest MM2 code for each MM1 value
  const hpVals = Array.from({ length: 256 }, (_, c) => decodeMonsterHp(c)), xpVals = Array.from({ length: 256 }, (_, c) => decodeMonsterXp(c)), stVals = Array.from({ length: 64 }, (_, c) => decodeMonsterStat(c));
  const err = (vals: number[], v: number) => { let best = Infinity; for (const x of vals) best = Math.min(best, Math.abs(x - v)); return best / v; };
  const stat = (name: string, vals: number[], xs: number[]) => {
    const nz = xs.filter(v => v > 0), e = nz.map(v => err(vals, v)); console.log(`    encode ${name}: zero (not representable, MM2 minimum 1) ${xs.length - nz.length}; exact ${e.filter(x => x === 0).length}/${nz.length}, max rel. error ${(Math.max(...e) * 100).toFixed(1)}%`);
  };
  stat('hp', hpVals, m1.map(r => r.hp)); stat('xp', xpVals, m1.map(r => r.xp)); stat('ac', stVals, m1.map(r => r.ac)); stat('dmg', stVals, m1.map(r => r.dmg)); stat('speed', stVals, m1.map(r => r.spd));
}
