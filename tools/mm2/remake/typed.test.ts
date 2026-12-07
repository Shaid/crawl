/**
 * Game-rules 28 in the engine: the encounter prompt's bribe amount (the reader call CODE+0x13004 inside CODE+0x12C6E, maxlen 4) and service 126's x / y
 * (CODE+0xD576, maxlen 2) are read by the game's own typed-number reader CODE+0x3EE0 run on the interpreter (`typedRead`, the routine harness `numline`, 27.1), the
 * prompt and the service taking raw keys; plus the stuck-state fixes of the fuzz audit (docs/mm2/remake-audit-2026-12.md "Fuzz audit"): an event's typed line
 * refuses a lone key, and nobody able to act in explore is the game-over routine. Needs the user's files; skips without them. No retail text is asserted.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { charPtr } from '../rules';
import { g as A } from '../rules-mem';
import { typedRead, runRoutine } from './screenrun';   // the oracle (the interpreter): the engine runs the ports
import { typedRead as portRead } from '../numline';
import { retreat } from '../rules16';
import { typedNumber } from '../numline';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const pk = (st: Mm2State, ...ks: (number | string)[]) => { for (const k of ks) run(st, { kind: 'promptKey', key: typeof k === 'string' ? k.charCodeAt(0) : k }); };
const V = (st: Mm2State) => Mm2Engine.view(st);
const gold = (st: Mm2State) => Array.from({ length: V(st).party.length }, (_, i) => st.mem.r32(charPtr(st.mem, i) + 0x66));
const mem = (st: Mm2State) => Buffer.from(st.mem.win);

/** a new game at an encounter prompt (not surprised by the monsters: the prompt asks) */
function atPrompt(from = 1): Mm2State {
  for (let seed = from; seed < from + 60; seed++) {
    const st = Mm2Engine.newGame(world(), seed) as Mm2State;
    run(st, { kind: 'warp', screen: 17 }, { kind: 'encounter' });
    if (st.mode === 'prompt') return st;
  }
  throw new Error('no prompt');
}

describe.skipIf(!have)('game-rules 28: the bribe amount on the game\'s reader', () => {
  it('the prompt takes B, then 1-3, then the amount\'s raw keys; the view says what it asks and the digits held; Esc goes back to the menu', () => {
    const st = atPrompt();
    expect(V(st).prompt!.ask ?? 'menu').toBe('menu');
    pk(st, 'B'); expect(V(st).prompt!.ask).toBe('bribe');
    pk(st, 'A'); expect(V(st).prompt!.ask).toBe('bribe');   // the sub-menu reads until Esc or 1-3
    pk(st, '2'); expect(V(st).prompt!.ask).toBe('amount'); expect(V(st).prompt!.amount!.text).toBe('');
    pk(st, '1', '5'); expect(V(st).prompt!.amount).toEqual({ text: '15', max: 4 });
    pk(st, 0x08); expect(V(st).prompt!.amount!.text).toBe('1');
    pk(st, '9', '9', '9', '9'); expect(V(st).prompt!.amount!.text).toBe('1999');   // maxlen 4: the fifth digit is ignored
    const g0 = gold(st);
    pk(st, 0x1b);
    // Esc: the reader returns 0, the prompt's loop asks again (CODE+0x1301C); nothing is paid
    expect(st.mode).toBe('prompt'); expect(V(st).prompt!.ask).toBe('menu'); expect(gold(st)).toEqual(g0);
  });

  it('an amount of 0 (Enter alone) goes back to the menu, as the game\'s loop does (the remake fought before); then A fights', () => {
    const st = atPrompt(3);
    pk(st, 'B', '2', 0x0d);
    expect(st.mode).toBe('prompt'); expect(V(st).prompt!.ask).toBe('menu');
    pk(st, 'A');
    expect(st.mode).toBe('battle');
  });

  it('a typed bribe leaves the bytes the whole-number command leaves (the routine is the same; only the amount\'s reader differs)', () => {
    let compared = 0;
    for (let from = 1; from < 40 && compared < 3; from += 7) {
      const a = atPrompt(from), b = Mm2Engine.restore(world(), Mm2Engine.save(a));
      for (const s of [a, b]) for (let i = 0; i < 6; i++) s.mem.w32(charPtr(s.mem, i) + 0x66, 900);
      pk(a, 'B', '2', '1', '2', '3', 0x08, '5', 0x0d);
      run(b, { kind: 'prompt', choice: 'bribe', bribe: { what: 'gold', amount: 125 } });
      expect(a.mode).toBe(b.mode);
      expect(mem(a).equals(mem(b))).toBe(true);
      compared++;
    }
    expect(compared).toBe(3);
  });

  it('a save in the middle of the amount restores the digits and ends byte for byte as the unbroken run; an older save (no keys) starts the prompt again', () => {
    const a = atPrompt(5);
    pk(a, 'B', '3', '4');
    const b = Mm2Engine.restore(world(), Mm2Engine.save(a));
    expect(V(b).prompt).toEqual(V(a).prompt);
    for (const s of [a, b]) pk(s, '0', 0x0d);
    expect(a.mode).toBe(b.mode); expect(mem(a).equals(mem(b))).toBe(true);
    // a save from before game-rules 28: the prompt object had no keys
    const c = atPrompt(5), o = JSON.parse(new TextDecoder().decode(Mm2Engine.save(c)));
    delete o.prompt.keys; delete o.prompt.ask; delete o.prompt.amount;
    const d = Mm2Engine.restore(world(), new TextEncoder().encode(JSON.stringify(o)));
    run(c, { kind: 'prompt', choice: 'run' }); run(d, { kind: 'prompt', choice: 'run' });
    expect(d.mode).toBe(c.mode); expect(mem(c).equals(mem(d))).toBe(true);
  });

  it('the run-time port (numline typedRead) gives the reader on the interpreter\'s value on random key scripts (null control: another maxlen disagrees)', () => {
    const st = atPrompt();
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
    let differ = 0;
    for (let n = 0; n < 40; n++) {
      const max = [1, 2, 4, 5, 6][n % 5], keys: number[] = [];
      for (let i = 0; i < 1 + Math.floor(rnd() * 8); i++) { const r = rnd(); keys.push(r < 0.7 ? 0x30 + Math.floor(rnd() * 10) : r < 0.85 ? 0x08 : r < 0.9 ? 0x1b : 0x41); }
      keys.push(0x0d);
      const r = typedRead(world().exe!, st.mem, max, keys), m = typedNumber(keys, max), p = portRead(max, keys);
      expect(p).toEqual({ ...r, text: p.text });
      expect(r.done).toBe(true); expect(r.value).toBe(m.value); expect(r.used).toBe(m.used);
      if (typedNumber(keys, max >= 5 ? 4 : max + 1).value !== r.value) differ++;   // null control: the reader with another maxlen
    }
    expect(differ).toBeGreaterThan(0);
  });
});

describe.skipIf(!have)('game-rules 28: service 126\'s x / y on the game\'s reader', () => {
  it('digits, Backspace and Enter are keys of the reader; x then y; the party lands where the typed whole numbers put it', () => {
    const a = Mm2Engine.newGame(world(), 6) as Mm2State, b = Mm2Engine.newGame(world(), 6) as Mm2State;
    run(a, { kind: 'visit', service: 'tele' }); run(b, { kind: 'visit', service: 'tele' });
    for (const k of [0x32, 0x08, 0x33, 0x0d]) run(a, { kind: 'svcKey', key: k });
    expect(V(a).service!.need).toBe('line'); expect(V(a).service!.line!.text).toBe('');
    run(a, { kind: 'svcKey', key: 0x34 }); expect(V(a).service!.line!.text).toBe('4');
    run(a, { kind: 'svcKey', key: 0x0d });
    run(b, { kind: 'answerLine', text: '3' }, { kind: 'answerLine', text: '4' });
    expect(a.mode).not.toBe('service');
    expect([a.mem.r8(A(-31217)), a.mem.r8(A(-31216))]).toEqual([3, 4]);
    expect(mem(a).equals(mem(b))).toBe(true);
  });

  it('a number above 15 is asked again; Esc gives 0; maxlen 2 keeps two digits', () => {
    const st = Mm2Engine.newGame(world(), 6) as Mm2State;
    run(st, { kind: 'visit', service: 'tele' });
    for (const k of [0x31, 0x39, 0x0d]) run(st, { kind: 'svcKey', key: k });   // 19: asked again
    expect(V(st).service!.need).toBe('line');
    for (const k of [0x31, 0x32, 0x33]) run(st, { kind: 'svcKey', key: k });
    expect(V(st).service!.line!.text).toBe('12');
    run(st, { kind: 'svcKey', key: 0x1b });   // Esc: 0
    for (const k of [0x35, 0x0d]) run(st, { kind: 'svcKey', key: k });
    expect(st.mode).not.toBe('service');
    expect([st.mem.r8(A(-31217)), st.mem.r8(A(-31216))]).toEqual([0, 5]);
  });

  it('saves: one in the middle of a number restores it; an older save holding a typed line (no marker) replays as before', () => {
    const a = Mm2Engine.newGame(world(), 6) as Mm2State;
    run(a, { kind: 'visit', service: 'tele' }, { kind: 'svcKey', key: 0x37 });
    const b = Mm2Engine.restore(world(), Mm2Engine.save(a));
    expect(V(b).service!.line!.text).toBe('7');
    for (const s of [a, b]) for (const k of [0x0d, 0x32, 0x0d]) run(s, { kind: 'svcKey', key: k });
    expect(mem(a).equals(mem(b))).toBe(true);
    // an older save: x answered by the old entry line, waiting at y
    const c = Mm2Engine.newGame(world(), 6) as Mm2State;
    run(c, { kind: 'visit', service: 'tele' }, { kind: 'answerLine', text: '7' });
    const d = Mm2Engine.restore(world(), Mm2Engine.save(c));
    for (const k of [0x32, 0x0d]) run(d, { kind: 'svcKey', key: k });
    expect(mem(a).equals(mem(d))).toBe(true);
  });
});

describe.skipIf(!have)('fuzz audit fixes in the engine', () => {
  it('an event script\'s typed line refuses a lone key (before, the key was kept as an answer the line could never take)', () => {
    const st = Mm2Engine.newGame(world(), 2) as Mm2State;
    st.mode = 'event'; st.ev = { snap: st.mem.clone(), answers: [], need: 'line', which: 0, shown: 0 };
    const ev = run(st, { kind: 'answer', key: 0x41 });
    expect(ev.some(e => e.what === 'refused')).toBe(true);
    expect(st.ev!.answers).toEqual([]);
    expect(st.mode).toBe('event');
  });

  it('nobody able to act in explore: the next command is the game-over routine (the main loop head\'s test, rules10); a debug encounter is refused, Enter goes on', () => {
    const st = Mm2Engine.newGame(world(), 2) as Mm2State;
    for (let i = 0; i < V(st).party.length; i++) st.mem.w8(charPtr(st.mem, i) + 38, 0x40);
    const ev = run(st, { kind: 'encounter' });
    expect(ev.some(e => e.what === 'party-wiped')).toBe(true);
    expect(st.mode).toBe('over');
    expect(run(st, { kind: 'encounter' }).some(e => e.what === 'refused')).toBe(true);
    run(st, { kind: 'answer', key: 0x0d });
    expect(st.mode).not.toBe('over');
    // null control: one member able -> the command runs
    const ok = Mm2Engine.newGame(world(), 2) as Mm2State;
    for (let i = 1; i < V(ok).party.length; i++) ok.mem.w8(charPtr(ok.mem, i) + 38, 0x40);
    run(ok, { kind: 'turn', by: 1 });
    expect(ok.mode).toBe('explore');
  });
});

describe.skipIf(!have)('fuzz audit: a fight a member ran from ends in `retreat` CODE+0x11646', () => {
  it('the member left behind unconscious dies there (condition >= 0x10 -> 0x81), the party stands on the attrib entry square, nobody able -> game over', () => {
    let tried = 0;
    for (let seed = 1; seed < 40; seed++) {
      const st = Mm2Engine.newGame(world(), seed) as Mm2State;
      run(st, { kind: 'warp', screen: 17 });
      const n = V(st).party.length;
      for (let i = 0; i < n; i++) { const p = charPtr(st.mem, i); st.mem.w16(p + 0x5e, 300); if (i > 0) st.mem.w8(p + 38, 0x40); }
      st.mem.w8(A(-22029), 100);   // the map's evade %: the run succeeds unless the roll is 100
      run(st, { kind: 'encounter' });
      if (st.mode === 'prompt') run(st, { kind: 'prompt', choice: 'attack' });
      if (st.mode !== 'battle') continue;
      const mn = V(st).battle?.menu;
      if (st.mode !== 'battle' || !mn || mn.member !== 0) continue;
      const ev = run(st, { kind: 'battleKey', key: 0x52 });
      if (!ev.some(e => e.what === 'char-fled')) continue;
      tried++;
      expect(ev.some(e => e.what === 'battle-fled')).toBe(true);
      const e = st.mem.r8(A(-22028));
      expect([st.mem.r8(A(-31217)), st.mem.r8(A(-31216))]).toEqual([e & 15, e >> 4]);
      for (let i = 0; i < V(st).party.length; i++) expect(st.mem.r8(charPtr(st.mem, i) + 38)).toBe(0x81);
      expect(st.mode).toBe('over');
      return;
    }
    expect(tried).toBeGreaterThan(0);
  });
  it('browser audit 2026-12-05: the last member able runs and the rest are dead: the retreat still runs (A4-31086 + 1, A4-20302 = 1) before the game over', () => {
    let tried = 0;
    for (let seed = 1; seed < 60; seed++) {
      const st = Mm2Engine.newGame(world(), seed) as Mm2State;
      run(st, { kind: 'warp', screen: 17 });
      const n = V(st).party.length;
      for (let i = 0; i < n; i++) { const p = charPtr(st.mem, i); st.mem.w16(p + 0x5e, 300); if (i > 0) st.mem.w8(p + 38, 0x81); }
      st.mem.w8(A(-22029), 100);
      run(st, { kind: 'encounter' });
      if (st.mode === 'prompt') run(st, { kind: 'prompt', choice: 'attack' });
      const mn = V(st).battle?.menu;
      if (st.mode !== 'battle' || !mn || mn.member !== 0) continue;
      const c0 = st.mem.r16(A(-31086));
      st.mem.w16(A(-20302), 0);
      const ev = run(st, { kind: 'battleKey', key: 0x52 });
      if (!ev.some(e => e.what === 'char-fled')) continue;
      tried++;
      expect(ev.some(e => e.what === 'battle-fled'), 'the retreat ran').toBe(true);
      expect(st.mem.r16(A(-31086))).toBe((c0 + 1) & 0xffff);
      expect(st.mem.r16(A(-20302))).toBe(1);
      expect(st.mode).toBe('over');
      return;
    }
    expect(tried).toBeGreaterThan(0);
  });
  it('the engine\'s port `retreat` writes the same bytes as the routine on the interpreter (game-rules 29.1; R3 retired)', () => {
    for (let seed = 1; seed < 9; seed++) {
      const st = Mm2Engine.newGame(world(), seed) as Mm2State;
      run(st, { kind: 'warp', screen: 17 + seed });
      const n = V(st).party.length;
      for (let i = 0; i < n; i++) st.mem.w8(charPtr(st.mem, i) + 38, [0, 0x10, 0x40, 0x0f, 0x81, 0x20][(i + seed) % 6]);
      st.mem.w8(A(-1315), seed % 3 === 0 ? 1 : 0); st.mem.w32(A(-16144), 1234 * seed); st.mem.w8(A(-16156), seed);
      const a = st.mem.clone(), b = st.mem.clone();
      runRoutine(world().exe!, a, 0x11646);
      retreat(b);
      expect(Buffer.from(a.win).equals(Buffer.from(b.win))).toBe(true);
      expect(Buffer.from(a.win).equals(Buffer.from(st.mem.win))).toBe(false);
    }
  });
});
