/**
 * The stuck-state fuzz audit (tools/mm-classic/fuzz.ts; docs/mm2/remake-audit-2026-12.md and docs/mm1/remake-audit-2026-12.md "Fuzz audit"). Without data: the
 * harness itself on a toy driver (it finds a planted stuck state, an exception and a save / load difference, replays and shrinks the repro; a clean toy reports
 * nothing). With the user's files: a small seeded run of each engine through its adapter reports no finding (the full runs are by hand:
 * `npx tsx tools/mm-classic/fuzz.ts both --steps 3000`), and the findings of the audit stay fixed.
 */
import { describe, it, expect, vi } from 'vitest';
import { fuzz, replay, minimize, stuckProbe, mouseCheck, rng, haveData, mm2Driver, mm1Driver, type Driver, type Ctx, type Finding } from './fuzz';
import type { MmAction } from './model';
import { Mm2Classic } from './mm2/adapter';
import { Mm2Engine, type Mm2View } from '../mm2/remake/engine';

vi.setConfig({ testTimeout: 240000 });

/** a toy title: a counter; 'sink' (only from 3) drops into a state where every listed action does nothing; 'boom' at 7 throws; 'lose' breaks save / load */
interface Toy { n: number; dead: boolean; lost: number }
function toy(plant: { sink?: boolean; boom?: boolean; lose?: boolean }): Driver<Toy> {
  const A = (id: string): MmAction => ({ id, cmd: id, keys: [], label: id });
  return {
    title: 'mm2', starts: ['a'],
    start: (seed, label) => ({ st: { n: 0, dead: false, lost: 0 }, ui: null, seed, label }),
    actions: c => c.st.dead ? [A('noop'), A('noop2')] : [A('inc'), A('dec'), ...(plant.sink && c.st.n === 3 ? [A('sink')] : []), ...(plant.lose ? [A('lose')] : [])],
    apply: (_c, id) => id,
    step: (c, cmd) => {
      const s = c.st;
      if (s.dead) return;
      if (cmd === 'inc') s.n++; else if (cmd === 'dec') s.n = Math.max(0, s.n - 1); else if (cmd === 'sink') s.dead = true; else if (cmd === 'lose') s.lost++;
      if (plant.boom && s.n === 7) throw new Error('boom');
    },
    sig: c => JSON.stringify(c.st),
    copy: c => ({ ...c, st: { ...c.st } }),
    save: c => new TextEncoder().encode(JSON.stringify({ n: c.st.n, dead: c.st.dead, lost: plant.lose ? 0 : c.st.lost })),
    restore: (c, b) => ({ ...c, st: JSON.parse(new TextDecoder().decode(b)) }),
    mode: c => (c.st.dead ? 'dead' : 'live'),
    terminal: () => false,
    weight: () => 1,
  };
}

describe('the fuzz harness (no data)', () => {
  it('the RNG is seeded and deterministic', () => {
    const a = rng(5), b = rng(5), c = rng(6);
    const xa = [a(), a(), a()], xb = [b(), b(), b()];
    expect(xa).toEqual(xb); expect([c(), c(), c()]).not.toEqual(xa);
  });
  it('a clean toy gives no finding; the same seed gives the same run', () => {
    const r1 = fuzz(toy({}), { seed: 1, steps: 400, episode: 50 }), r2 = fuzz(toy({}), { seed: 1, steps: 400, episode: 50 });
    expect(r1.findings).toEqual([]); expect(r1.modes).toEqual(r2.modes);
  });
  it('a planted stuck state is found with a repro that replays to it and shrinks to the actions that lead there', () => {
    const d = toy({ sink: true });
    const r = fuzz(d, { seed: 2, steps: 2000, episode: 200, idle: 4, minimize: true });
    const f = r.findings.find(x => x.kind === 'stuck')!;
    expect(f).toBeTruthy(); expect(f.mode).toBe('dead');
    const p = replay(d, f.seed, f.start, f.actions);
    expect(stuckProbe(d, p.c!).stuck).toBe(true);
    expect(f.actions[f.actions.length - 1]).toBe('sink');
    expect(f.actions.filter(x => x === 'inc').length).toBeGreaterThanOrEqual(3);
    // null control: without the plant the probe finds progress
    const q = replay(toy({}), f.seed, f.start, f.actions.filter(x => x !== 'sink'));
    expect(stuckProbe(toy({}), q.c!).stuck).toBe(false);
  });
  it('a planted exception and a save / load that drops state are found', () => {
    const e = fuzz(toy({ boom: true }), { seed: 3, steps: 3000, episode: 300 });
    expect(e.findings.some(f => f.kind === 'exception' && /boom/.test(f.detail))).toBe(true);
    const s = fuzz(toy({ lose: true }), { seed: 3, steps: 300, episode: 100, saveEvery: 5 });
    expect(s.findings.some(f => f.kind === 'saveload')).toBe(true);
  });
  it('mouse-only reachability: a wait whose clickable regions all do nothing is found; a region that moves the state clears it', () => {
    // the toy's 'screen': at the sink only 'noop' is clickable (it does nothing); elsewhere 'inc' is
    const d: Driver<Toy> = { ...toy({ sink: true }), clicks: c => (c.st.dead ? [['noop'], ['noop2']] : [['noop'], ['inc']]) };
    const r = fuzz(d, { seed: 2, steps: 2000, episode: 200, idle: 4, mouseEvery: 1 });
    expect(r.mouse!.checked).toBeGreaterThan(0);
    expect(r.findings.some(f => f.kind === 'mouse' && f.mode === 'dead')).toBe(true);
    expect(r.mouse!.byMode.live[1]).toBe(0);
    const live = d.start(1, 'a');
    expect(mouseCheck(d, live)).toEqual({ regions: 2, out: 'inc' });
    // null control: no remaster -> no check, no finding
    const n = fuzz(toy({ sink: true }), { seed: 2, steps: 300, episode: 100, mouseEvery: 1 });
    expect(n.mouse!.checked).toBe(0); expect(n.findings.some(f => f.kind === 'mouse')).toBe(false);
  });
  it('minimize keeps a finding that needs its whole list', () => {
    const d = toy({ sink: true });
    const f: Finding = { title: 'mm2', kind: 'stuck', seed: 1, start: 'a', actions: ['inc', 'inc', 'inc', 'sink'], mode: 'dead', detail: '' };
    expect(minimize(d, f)).toEqual(['inc', 'inc', 'inc', 'sink']);
  });
});

describe('MM2 adapter: the waits the audit found unanswerable (no data)', () => {
  const base = { mode: 'event', party: [], gameOver: false, battle: null, prompt: null, service: null, loot: [], front: null } as unknown as Mm2View;
  it('an event\'s typed line lists an entry line (letters, digits, Backspace) whose Enter sends the line; Esc sends an empty line', () => {
    const ad = new Mm2Classic(), v = { ...base, event: { text: [], need: 'line' } } as unknown as Mm2View;
    const ids = ad.actions(v).map(a => a.id);
    expect(ids).toContain('line.enter'); expect(ids).toContain('line.key.A'); expect(ids).toContain('line.esc');
    expect(ids.some(i => i.startsWith('event.key.'))).toBe(false);   // a lone key is not an answer to a line
    for (const id of ['line.key.B', 'line.key.4', 'line.key.C', 'line.back']) expect(ad.apply(v, id)).toBeNull();
    expect(ad.apply(v, 'line.enter')).toEqual({ kind: 'answerLine', text: 'B4' });
    expect(ad.apply(v, 'line.esc')).toEqual({ kind: 'answerLine', text: '' });
    // a key wait keeps its single keys
    const k = { ...base, event: { text: [], need: 'key' } } as unknown as Mm2View;
    expect(ad.actions(k).some(a => a.id === 'event.key.Space')).toBe(true);
  });
  it('the front end\'s roster screen lists the letters, digits and Ctrl-letters it reads', () => {
    const ad = new Mm2Classic(), v = { ...base, mode: 'front', front: { screen: 'roster', keys: 0 } } as unknown as Mm2View;
    const acts = ad.actions(v);
    expect(acts.find(a => a.id === 'front.key.KeyZ')?.cmd).toEqual({ kind: 'feKey', key: 0x5a });
    expect(acts.find(a => a.id === 'front.key.Digit3')?.cmd).toEqual({ kind: 'feKey', key: 0x33 });
    expect(acts.find(a => a.id === 'front.ctrl.A')?.cmd).toEqual({ kind: 'feKey', key: 1 });
    // null control: the title has its menu only
    expect(ad.actions({ ...v, front: { screen: 'title', keys: 0 } } as unknown as Mm2View).some(a => a.id === 'front.key.KeyZ')).toBe(false);
  });
});

describe.skipIf(!haveData.mm2())('MM2 fuzz (retail files, small budget)', () => {
  it('a seeded run through the adapter (and the remaster\'s regions) reports no stuck state, exception, save / load or region finding', async () => {
    const d = await mm2Driver(true);
    const r = fuzz(d, { seed: 11, steps: 160, episode: 80, saveEvery: 13, regionEvery: 11, mouseEvery: 5 });
    expect(r.findings).toEqual([]);
    expect(r.steps).toBe(160);
    expect(r.mouse!.checked).toBeGreaterThan(0); expect(r.mouse!.dead).toBe(0);
  });
  it('mouse-only: the front end (roster, creation, viewer) and the control room each have a clickable way out', async () => {
    const d = await mm2Driver(true);
    for (const [label, ids] of [['front', ['menu.town']], ['front', ['menu.create']], ['front', ['menu.roster', 'front.key.KeyA']], ['middlegate', ['dbg.control']]] as [string, string[]][]) {
      const c = d.start(3, label);
      for (const id of ids) { const cmd = d.apply(c, id); expect(cmd, id).not.toBeNull(); d.step(c, cmd); }
      const q = mouseCheck(d, c)!;
      expect(q.out, `${label} ${ids.join(',')}`).not.toBeNull();
      expect(d.regions(c)).toEqual([]);
    }
  });
  it('the fuzz\'s debug openings and a bribe typed on the reader: the prompt never waits with nothing listed', async () => {
    const d = await mm2Driver(false);
    for (let seed = 1; seed < 30; seed++) {
      const c: Ctx<ReturnType<typeof Mm2Engine.newGame>> = d.start(seed, 'screen17', true);
      for (const id of ['dbg.encounter', 'prompt.bribe', 'bribe.gold', 'bribe.digit.1', 'bribe.delete', 'bribe.pay']) {
        const listed = d.actions(c).some(a => a.id === id);
        if (!listed) break;
        const cmd = d.apply(c, id); if (cmd) d.step(c, cmd);
      }
      if (c.st.mode !== 'prompt') continue;
      // amount 0: back at the menu (the game's loop), and every wait lists something that moves it
      expect(Mm2Engine.view(c.st).prompt!.ask).toBe('menu');
      expect(stuckProbe(d, c).stuck).toBe(false);
      return;
    }
    throw new Error('no prompt');
  });
});

describe.skipIf(!haveData.mm1())('MM1 fuzz (retail files, small budget)', () => {
  it('a seeded run through the adapter (and the remaster\'s regions) reports no stuck state, exception, save / load or region finding', () => {
    const d = mm1Driver(true);
    const r = fuzz(d, { seed: 11, steps: 80, episode: 40, saveEvery: 13, regionEvery: 11, mouseEvery: 7 });
    expect(r.findings).toEqual([]);
    expect(r.steps).toBe(80);
    expect(r.mouse!.checked).toBeGreaterThan(0); expect(r.mouse!.dead).toBe(0);
  });
});
