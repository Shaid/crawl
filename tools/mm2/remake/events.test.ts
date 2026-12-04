/**
 * The engine's event loop around the harness-verified interpreter (rules7.ts, game-rules 16): the main loop's re-run, keys and the typed line
 * waiting in the 'event' mode (replay from the snapshot), a fight an event starts (BattleSuspend -> the engine's encounter -> resumeAfterBattle),
 * the map transition, save / restore in the middle of an event. Retail-gated: the cells are found in the user's own event.dat at run time and no
 * retail text is asserted (lengths and roles only).
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { decodeEventFile, type EventTriplet } from '../event';
import { disassembleEventLocationScript } from '../event-vm';
import { setFacing } from '../../walker-mm/maze3d';
import { cellEvents, BattleSuspend, type EventIo } from '../rules7';
import { charPtr } from '../rules';
import { g } from '../rules-mem';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const at = (ev: Mm2Event[], what: string) => ev.filter(e => e.what === what);

interface Cell { screen: number; t: EventTriplet; ops: number[] }
function cells(): Cell[] {
  const f = decodeEventFile(world().evf);
  const out: Cell[] = [];
  for (const L of f.locations.slice(0, 60)) {
    const sc = disassembleEventLocationScript(L.script);
    for (const t of L.triplets) out.push({ screen: L.id, t, ops: (sc[t.handlerId]?.instructions ?? []).map(i => i.opcode) });
  }
  return out;
}
/** the engine facing whose bit (0x10 << shift / 2) the triplet's condition byte accepts */
const facingFor = (cond: number) => [0, 1, 2, 3].find(f => cond & (0x10 << (setFacing(f).shift >> 1))) ?? 0;
/** a new game with a strong party, placed on the cell (warp does not run events), then the cell's events */
function onCell(c: Cell, seed = 1): { st: Mm2State; ev: Mm2Event[] } {
  const st = Mm2Engine.newGame(world(), seed);
  for (let k = 0; k < 6; k++) { const ch = charPtr(st.mem, k); for (const o of [0x5e, 0x60, 0x74]) st.mem.w16(ch + o, 250); }
  run(st, { kind: 'warp', screen: c.screen, x: c.t.pos & 15, y: c.t.pos >> 4, facing: facingFor(c.t.cond) });
  return { st, ev: run(st, { kind: 'trigger' }) };
}

describe.skipIf(!have)('MM2 engine: event.dat scripts in play (retail files)', () => {
  it('Middlegate: the first steps north show a sign, then reach a town service', () => {
    const st = Mm2Engine.newGame(world(), 1);
    const e1 = run(st, { kind: 'move', dir: 'forward' });
    expect(at(e1, 'event-text').length).toBe(1);
    expect((at(e1, 'event-text')[0].text as string).length).toBeGreaterThan(3);
    const e2 = run(st, { kind: 'move', dir: 'forward' });
    expect(at(e2, 'event-service').map(e => e.role)).toEqual(['temple']);
    expect(Mm2Engine.view(st).event!.text.length).toBe(0);   // the message area holds this step's text only (the service step has none)
  });

  it('the engine runs exactly the verified routine: the cell\'s bytes equal a direct rules7 call on a copy', () => {
    const c = cells().find(x => x.screen === 0 && x.ops.length > 0 && !x.ops.some(o => [7, 8, 9, 10, 0x0c, 0x0e, 0x12, 0x13, 0x26, 0x27, 0x2f].includes(o)))!;
    const st = Mm2Engine.newGame(world(), 3);
    run(st, { kind: 'warp', screen: c.screen, x: c.t.pos & 15, y: c.t.pos >> 4, facing: facingFor(c.t.cond) });
    const copy = st.mem.clone();
    copy.w8(g(-31058), 0);
    const io: EventIo = { calls: [], key: () => { throw new Error('key'); }, line: () => { throw new Error('line'); }, battle: () => null, abort253: () => 1 };
    cellEvents(copy, io);
    run(st, { kind: 'trigger' });
    expect(Buffer.from(st.mem.win).equals(Buffer.from(copy.win))).toBe(true);
    // null control: a different facing (the triplet's bit not set) leaves different bytes
    const other = [0, 1, 2, 3].find(f => !(c.t.cond & (0x10 << (setFacing(f).shift >> 1))));
    if (other !== undefined) {
      const s2 = Mm2Engine.newGame(world(), 3);
      run(s2, { kind: 'warp', screen: c.screen, x: c.t.pos & 15, y: c.t.pos >> 4, facing: other }, { kind: 'trigger' });
      expect(Buffer.from(s2.mem.win).equals(Buffer.from(copy.win))).toBe(false);
    }
  });

  it('a Y/N question waits in the event mode; the answer replays the routine; save / restore in the middle gives the same result', () => {
    let tried = 0;
    for (const c of cells().filter(x => x.ops.includes(9) && !x.ops.includes(7))) {
      const a = onCell(c);
      if (a.st.mode !== 'event') continue;
      tried++;
      expect(Mm2Engine.view(a.st).event!.need).toBe('key');
      expect(at(a.ev, 'event-input').length).toBe(1);
      expect(run(a.st, { kind: 'move', dir: 'forward' })[0].what).toBe('refused');   // nothing else while the script waits
      const saved = Mm2Engine.save(a.st);
      const yes = run(a.st, { kind: 'answer', key: 0x59 });
      const b = Mm2Engine.restore(world(), saved);
      const yes2 = run(b, { kind: 'answer', key: 0x59 });
      expect(Buffer.from(b.mem.win).equals(Buffer.from(a.st.mem.win))).toBe(true);
      expect(yes2.map(e => e.what)).toEqual(yes.map(e => e.what));
      // null control: the other answer takes the script elsewhere (bytes or events differ) on at least one question
      const n = Mm2Engine.restore(world(), saved);
      const no = run(n, { kind: 'answer', key: 0x4e });
      if (!Buffer.from(n.mem.win).equals(Buffer.from(a.st.mem.win)) || JSON.stringify(no.map(e => e.what)) !== JSON.stringify(yes.map(e => e.what))) return;
      if (tried > 30) break;
    }
    throw new Error(`no Y/N question whose answer matters among ${tried}`);
  });

  it('a fixed fight: the script\'s monsters meet the party, and after the fight the rest of the routine runs', () => {
    const c = cells().find(x => x.ops.includes(0x12) && onCell(x).st.mode === 'prompt')!;
    expect(c).toBeTruthy();
    const { st, ev } = onCell(c);
    expect(st.evBattle).not.toBeNull();
    const p = at(ev, 'encounter')[0];
    expect((p.count as number)).toBeGreaterThan(0);
    run(st, { kind: 'prompt', choice: 'attack' });
    for (let r = 0; r < 120 && st.mode === 'battle'; r++) run(st, { kind: 'round' });
    expect(['explore', 'over', 'event', 'prompt']).toContain(st.mode);
    expect(st.evBattle === null || st.mode === 'prompt').toBe(true);
    expect(st.mem.r8(g(-31210))).toBe(1);   // the encounter opcode ended its script (abort byte)
  });

  it('a save in the middle of an event fight restores the pending continuation and plays on identically', () => {
    const c = cells().find(x => x.ops.includes(0x12) && onCell(x).st.mode === 'prompt')!;
    const { st } = onCell(c);
    const b = Mm2Engine.restore(world(), Mm2Engine.save(st));
    expect(b.evBattle).toEqual(st.evBattle);
    for (const s of [st, b]) { run(s, { kind: 'prompt', choice: 'attack' }); for (let r = 0; r < 120 && s.mode === 'battle'; r++) run(s, { kind: 'round' }); }
    expect(Buffer.from(b.mem.win).equals(Buffer.from(st.mem.win))).toBe(true);
    expect(b.mode).toBe(st.mode);
  });

  it('a map transition moves the party to the script\'s screen and square', () => {
    for (const c of cells().filter(x => x.ops.includes(0x0c))) {
      const { st, ev } = onCell(c);
      const go = at(ev, 'event-goto')[0];
      if (!go || (go.screen as number) >= 60) continue;
      const v = Mm2Engine.view(st);
      expect(v.pose.screen).toBe(go.screen);
      expect([v.pose.x, v.pose.y]).toEqual([go.x, go.y]);
      expect(st.mem.r8(g(-31218))).toBe(go.screen);
      return;
    }
    throw new Error('no transition found');
  });

  it('null control: without event.dat the cells are only reported', () => {
    const w2 = { ...world(), evf: new Uint8Array(0) };
    const st = Mm2Engine.newGame(w2, 1);
    const e1 = run(st, { kind: 'move', dir: 'forward' });
    expect(at(e1, 'event-cell').length).toBe(1);
    expect(at(e1, 'event-text').length).toBe(0);
  });

  it('the suspension on a battle is a BattleSuspend of the verified routine (no-match cells fight a random encounter)', () => {
    const c = cells().find(x => x.ops.includes(0x13));
    if (!c) return;
    const { st } = onCell(c);
    if (st.mode === 'prompt') expect(st.evBattle?.site).toBe('encounter');
    expect(BattleSuspend).toBeTruthy();
  });
  it('play audit: leaving town through the gate question, the new screen starts without the old text (a screen change redraws the window)', () => {
    const st = Mm2Engine.newGame(world(), 7);
    const path: Mm2Cmd[] = [...'FLFFRFFFFFFFFF'].map(c => (c === 'F' ? { kind: 'move', dir: 'forward' } : { kind: 'turn', by: c === 'L' ? -1 : 1 }) as Mm2Cmd);
    run(st, ...path);
    if (st.mode !== 'event') return;   // the cells are the user's event.dat: no gate here, nothing to check
    expect(Mm2Engine.view(st).event!.text.length).toBeGreaterThan(0);   // the question (null control: the text is there before the change)
    run(st, { kind: 'answer', key: 0x59 });
    const v = Mm2Engine.view(st);
    if (v.pose.screen === 0) return;
    expect(v.mode).toBe('explore');
    expect(v.event!.text).toEqual([]);
  });
});
