/**
 * `rt-port-mm1-battle` P3 control flow: the battle driver (battle-driver.ts) against the image engine (`mm1Oracle.image`), command by command on the user's own files
 * (skips cleanly without data/mm1/dosega). Seeded walks with debug encounters under census keys (spells, items, run, bribe, protect, sheets), a party at 1 HP (lost
 * battle -> death screen), save / restore in the middle of a battle. Per command: the events, the video planes, the frames, the sound clips, and the game's memory
 * (DS and the code segment's patched bytes) equal, except the display scratch words the screen ports do not keep (DS:3BB8..3BBA, the delay's register scratch)
 * and the key-wait poll counter DS:3C06 (the engine's own poll model advances it the same way on both). A null control: one flipped key breaks the equality.
 * No retail byte or text is in this file.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, mm1Oracle, waitOf, type Mm1State, type Mm1World, type Mm1Cmd } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { member, NPARTY } from './image';
import type { Mm1Event } from './engine';

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));

vi.setConfig({ testTimeout: 600000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const SCRATCH = (k: number) => k >= 0x3bb8 && k <= 0x3bba;

function stepBoth(a: Mm1State, b: Mm1State, c: Mm1Cmd) {
  const ea = Mm1Engine.step(a, [c]);
  mm1Oracle.image = true;
  const eb = Mm1Engine.step(b, [c]);
  mm1Oracle.image = false;
  return { ea, eb };
}
/** what differs between the two engines after a command (empty = equal) */
function diff(a: Mm1State, b: Mm1State, ea: unknown, eb: unknown): string[] {
  const d: string[] = [];
  if (JSON.stringify(ea) !== JSON.stringify(eb)) d.push('events');
  if (a.mode !== b.mode) d.push(`mode ${a.mode}/${b.mode}`);
  for (let k = 0; k < 0xf000; k++) if (a.mem.ds[k] !== b.mem.ds[k] && !SCRATCH(k) && k !== 0x3c06) { d.push(`ds ${k.toString(16)}`); break; }
  for (let k = 0; k < a.mem.cs.length; k++) if (a.mem.cs[k] !== b.mem.cs[k]) { d.push(`cs ${k.toString(16)}`); break; }
  for (let p = 0; p < 4; p++) if (Buffer.compare(Buffer.from(a.video.planes[p]), Buffer.from(b.video.planes[p]))) { d.push(`video plane ${p}`); break; }
  if (JSON.stringify(a.clips) !== JSON.stringify(b.clips)) d.push('clips');
  if (JSON.stringify((a.frames ?? []).map(f => [f.units, f.via])) !== JSON.stringify((b.frames ?? []).map(f => [f.units, f.via]))) d.push('frames');
  // the clip clock is the documented gap model's (battle-costs.ts): within 1.5 timer ticks (393216 clocks) of the image's
  if (Math.abs((a.clip?.clock ?? 0) - (b.clip?.clock ?? 0)) >= 393216) d.push('clock');
  return d;
}
const POOL = [...'AAAAAFFSSBBRDECCUQP123456', '\r', '\x1b', ' '].map(c => c.charCodeAt(0));
function walk(seed: number, steps: number, hp1: boolean) {
  const a = Mm1Engine.newGame(W(), seed, {});
  mm1Oracle.image = true; const b = Mm1Engine.newGame(W(), seed, {}); mm1Oracle.image = false;
  if (hp1) for (const s of [a, b]) for (let i = 0; i < s.mem.r8(NPARTY); i++) s.mem.w16(member(s.mem, i) + 0x33, 1);
  let rs = seed; const rnd = (n: number) => { rs = (Math.imul(rs, 1103515245) + 12345) & 0x7fffffff; return (rs >>> 8) % n; };
  const bad: string[] = []; const seen = new Set<string>();
  for (let i = 0; i < steps && a.mode !== 'over'; i++) {
    const m = a.mode;
    const c: Mm1Cmd = m === 'explore' ? { kind: 'encounter' } : { kind: 'key', key: m === 'greeting' ? [0x41, 0x41, 0x52, 0x42][rnd(4)] : hp1 ? [0x42, 0x42, 0x41][rnd(3)] : POOL[rnd(POOL.length)], polls: 500 + i };
    const { ea, eb } = stepBoth(a, b, c);
    for (const e of ea) if (e.what === 'battle' || e.what === 'alldead') seen.add(e.what + (e as { result?: string }).result);
    const d = diff(a, b, ea, eb);
    if (d.length) { bad.push(`step ${i} ${JSON.stringify(c)}: ${d.join(', ')}`); break; }
  }
  return { a, b, bad, seen };
}

describe.skipIf(!have)('MM1 battle driver against the image engine (retail data)', () => {
  it('seeded walks with encounters: events, video, frames, clips, memory equal command by command', () => {
    const won = new Set<string>();
    for (const seed of [3, 5, 8]) { const r = walk(seed, 160, false); expect(r.bad).toEqual([]); r.seen.forEach(x => won.add(x)); }
    expect(won.size).toBeGreaterThan(0);
  });
  it('a lost battle: the driver hands over to the game\'s death screen and the runs stay equal', () => {
    const r = walk(99, 120, true);
    expect(r.bad).toEqual([]);
    expect(r.seen.has('battledead') || r.seen.has('alldead')).toBe(true);
  });
  it('save and restore in the middle of a battle play on the same as the unbroken run', () => {
    const a = Mm1Engine.newGame(W(), 5, {});
    Mm1Engine.step(a, [{ kind: 'encounter' }]);
    for (const k of [0x41, 0x41, 0x41]) Mm1Engine.step(a, [{ kind: 'key', key: k, polls: 3 }]);
    expect(['battle', 'greeting']).toContain(a.mode);
    const b = Mm1Engine.restore(W(), Mm1Engine.save(a));
    for (const k of [0x41, 0x46, 0x42, 0x41]) {
      const ea = Mm1Engine.step(a, [{ kind: 'key', key: k, polls: 7 }]), eb = Mm1Engine.step(b, [{ kind: 'key', key: k, polls: 7 }]);
      expect(diff(a, b, ea, eb)).toEqual([]);
    }
  });
  it('null control: a different key breaks the equality', () => {
    const a = Mm1Engine.newGame(W(), 5, {}), b = Mm1Engine.newGame(W(), 5, {});
    Mm1Engine.step(a, [{ kind: 'encounter' }]); Mm1Engine.step(b, [{ kind: 'encounter' }]);
    const ea = Mm1Engine.step(a, [{ kind: 'key', key: 0x41, polls: 3 }]), eb = Mm1Engine.step(b, [{ kind: 'key', key: 0x52, polls: 3 }]);
    expect(diff(a, b, ea, eb)).not.toEqual([]);
  });
});

/** the cast menu (`rt-port-mm1-battle` P3, cast prompts): the party's Sorcerer (member 5, spell level 3, SP `sp`) driven prompt by prompt on both paths; the script is a list of
 *  keys sent from the moment his option line is up (the others block), and every key's events, video, frames, clips, memory and key-wait address (`waitOf`) must equal the image's. */
/** member 5's name from the game's memory (the record's name bytes), and whether it is his turn at the command wait (current member index DS:3BF4) */
const nameOf = (s: Mm1State) => { const p = member(s.mem, 5); let n = ''; for (let k = 0; k < 16 && s.mem.r8(p + k); k++) n += String.fromCharCode(s.mem.r8(p + k)); return n; };
const isCaster = (s: Mm1State) => s.mode === 'battle' && waitOf(s) === 0x980c && s.mem.r8(0x3bf4) === 5;
const texts = (e: { what: string; text?: string }[]) => e.filter(x => x.what === 'text').map(x => (x.text ?? '').trim()).filter(Boolean).join('|');
function castScenario(seed: number, sp: number, keys: string, grow = false) {
  const mk = () => {
    const s = Mm1Engine.newGame(W(), seed, {});
    for (let i = 0; grow && i < 6; i++) { const q = member(s.mem, i); for (const o of [0x33, 0x35, 0x37]) s.mem.w16(q + o, 999); }
    const q = member(s.mem, 5); s.mem.w8(q + 0x2f, 3); s.mem.w8(q + 0x30, 3); s.mem.w16(q + 0x2b, sp);
    return s;
  };
  const a = mk(); mm1Oracle.image = true; const b = mk(); mm1Oracle.image = false;
  let ea: Mm1Event[] = Mm1Engine.step(a, [{ kind: 'encounter' }]); mm1Oracle.image = true; Mm1Engine.step(b, [{ kind: 'encounter' }]); mm1Oracle.image = false;
  const bad: string[] = [], waits: string[] = [], said: string[] = [], seen: string[] = [];
  let i = 0;
  const feed = (k: string, n: number) => {
    const c: Mm1Cmd = { kind: 'key', key: k.charCodeAt(0), polls: 5 + n };
    const r = stepBoth(a, b, c); ea = r.ea;
    const d = diff(a, b, r.ea, r.eb);
    if (waitOf(a) !== waitOf(b)) d.push(`waitOf ${waitOf(a)?.toString(16)}/${waitOf(b)?.toString(16)}`);
    if (d.length) bad.push(`key ${JSON.stringify(k)}: ${d.join(', ')}`);
    waits.push(waitOf(a)?.toString(16) ?? a.mode); said.push(texts(r.ea));
    for (const e of r.ea) if (e.what === 'battle') seen.push((e as { result?: string }).result ?? '');
  };
  // advance to the Sorcerer's option line: the greeting is answered, the other members block
  for (let n = 0; n < 40 && !isCaster(a); n++, i++) feed(a.mode === 'greeting' ? 'A' : 'B', i);
  expect(isCaster(a)).toBe(true);
  expect(texts(ea)).toContain(nameOf(a));                        // his name (read from the member record) is on the screen
  bad.length = 0; waits.length = 0; said.length = 0;
  for (const k of keys) { if (a.mode !== 'battle') break; feed(k, i++); }
  return { a, bad, waits, said, seen, name: nameOf(a) };
}

describe.skipIf(!have)('MM1 battle driver, the cast prompts (retail data)', () => {
  it('an attack spell on a group: level, number, group, then the round goes on; each prompt reports the game\'s own wait address', () => {
    const r = castScenario(5, 30, 'C21A');
    expect(r.bad).toEqual([]);
    expect(r.waits.slice(0, 4)).toEqual(['c7ec', 'c82a', 'cb3d', '980c']);
    expect(r.said[3]).toContain(r.name);                             // the cast's message names the caster
    expect(r.said[3]).not.toEqual(r.said[0]);
  });
  it('a heal on a member (character prompt), a spell with no target prompt (confirm), a group prompt after a refused slot', () => {
    for (const keys of ['C26\r1', 'C26\r4', 'C11\r', 'C15A', 'C12\r']) {
      const r = castScenario(5, 30, keys.replace('\r', '\r'));
      expect(r.bad, keys).toEqual([]);
    }
    const heal = castScenario(5, 30, 'C26');
    expect(heal.waits).toEqual(['c7ec', 'c82a', 'caca']);
    const flat = castScenario(5, 30, 'C11');
    expect(flat.waits).toEqual(['c7ec', 'c82a', 'ca0b']);
    expect(castScenario(5, 30, 'C11\r').waits[3]).toBe('980c');   // the confirmation ends the cast and the round goes on
  });
  it('a spell the sorcerer cannot pay for (spell points) or cast in a fight stays out of the prompts and the round goes on', () => {
    for (const keys of ['C21', 'C23', 'C12']) {
      const r = castScenario(5, 1, keys);
      expect(r.bad, keys).toEqual([]);
      expect(r.waits[2], keys).toBe('980c');
    }
    expect(castScenario(5, 1, 'C21').said[2]).not.toEqual('');       // the refusal prints a message
  });
  it('browser check 2026-12-12: A / F / S for a back-rank sorcerer are not on his option line; the game keeps waiting there with the option box drawn (both paths, the picture unchanged)', () => {
    const r = castScenario(560, 5, '');
    expect([0x38b4, 0x38b5, 0x38b7].map(x => r.a.mem.r8(x))).toEqual([0x20, 0x20, 0x20]);
    const before = r.a.video.planes.map(p => Buffer.from(p).toString('base64'));
    const r2 = castScenario(560, 5, 'AFSAF');
    expect(r2.bad).toEqual([]);
    expect(r2.waits.every(w => w === '980c')).toBe(true);
    expect(r2.a.video.planes.map(p => Buffer.from(p).toString('base64'))).toEqual(before);
  });
  it('invalid level / number keys are ignored at the same prompt; Esc backs out of each prompt to the option line', () => {
    const r = castScenario(5, 30, 'C9080\r4x');
    expect(r.bad).toEqual([]);
    expect(r.waits.slice(0, 6)).toEqual(['c7ec', 'c7ec', 'c7ec', 'c7ec', 'c7ec', 'c7ec']);
    for (const keys of ['C\x1b', 'C1\x1b', 'C2\x1b', 'C21\x1b', 'C26\x1b', 'C11\x1b']) {
      const e = castScenario(5, 30, keys);
      expect(e.bad, keys).toEqual([]);
      expect(e.waits[e.waits.length - 1], keys).toBe('980c');
      expect(isCaster(e.a), keys).toBe(true);                       // back at his own command wait
    }
  });
  it('the cast that kills the last monster ends the battle (victory) on both paths', () => {
    // all of the party at 999 HP, the Sorcerer at 99 SP; the others block, he casts the damage spell at the first group each round until the last monster falls
    const mk = () => { const s = Mm1Engine.newGame(W(), 3, {}); for (let i = 0; i < 6; i++) { const q = member(s.mem, i); for (const o of [0x33, 0x35, 0x37]) s.mem.w16(q + o, 999); } const q = member(s.mem, 5); s.mem.w8(q + 0x2f, 3); s.mem.w8(q + 0x30, 3); s.mem.w16(q + 0x2b, 99); return s; };
    const a = mk(); mm1Oracle.image = true; const b = mk(); mm1Oracle.image = false;
    Mm1Engine.step(a, [{ kind: 'encounter' }]); mm1Oracle.image = true; Mm1Engine.step(b, [{ kind: 'encounter' }]); mm1Oracle.image = false;
    let won = '', lastKeys = '';
    const bad: string[] = [];
    for (let n = 0; n < 120 && !won && a.mode !== 'explore' && a.mode !== 'over'; n++) {
      const w = waitOf(a);
      const k = a.mode === 'greeting' ? 'A' : w === 0x980c ? (isCaster(a) ? 'C' : 'B') : w === 0xc7ec ? '2' : w === 0xc82a ? '1' : w === 0xcb3d ? 'A' : '\r';
      lastKeys = (lastKeys + k).slice(-6);
      const r = stepBoth(a, b, { kind: 'key', key: k.charCodeAt(0), polls: 5 + n });
      const d = diff(a, b, r.ea, r.eb);
      if (d.length) bad.push(`key ${k} (${n}): ${d.join(', ')}`);
      for (const e of r.ea) if (e.what === 'battle') won = (e as { result?: string }).result ?? '';
    }
    expect(bad).toEqual([]);
    expect(won).toBe('won');
    expect(lastKeys.endsWith('C21\r')).toBe(true);                      // the last group is one monster: the cast asks for the confirmation, not a group
    expect(a.mode).not.toBe('battle');
  });
  it('null control: a different spell number gives a different cast on the same path', () => {
    const a = castScenario(5, 30, 'C21A'), b = castScenario(5, 30, 'C22A');
    expect(a.said[3]).not.toEqual(b.said[3]);
  });
});
