/**
 * The services' own screens in the engine (game-rules 24): at every wait of a town service the engine runs the service's screen port (`services.ts`, inventory M4;
 * the routine on the 68000 interpreter before 2026-12-08) from the service's entry with the same answers, on a copy of the memory, and keeps its drawing for the
 * view. The picture port must stop at the same wait as the ported routine that keeps the state (`gfxOk`); the interpreter run below is the oracle, its memory must end equal to the port's where the two cover the same bytes, and the screen must hold
 * text. Needs the user's files.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { GfxPages } from '../cpu';
import { runPicture } from './screenrun';
import { runService2, SERVICE2_ENTRY, type Service2Name } from '../rules12';
import { runService, SERVICE_ENTRY, type ServiceName } from '../rules8';
import { g } from '../rules-mem';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const textCells = (gfx: unknown[]) => { const p = new GfxPages(); p.replay(gfx as never); return p.pages[0].flat().filter(c => c && c.ch > 0x20).length; };

describe.skipIf(!have)('MM2 service screens from the game\'s own routines', () => {
  const scripts: [ServiceName | Service2Name, (number | string)[]][] = [
    ['temple', [0x59, 0x32, 0x31, 0x41, 0x20, 0x1b]], ['guild', [0x59, 0x41, 0x20, 0x1b]], ['training', [0x59, 0x32, 0x1b]], ['shop', [0x59, 0x41, 0x41, 0x20, 0x1b, 0x1b]],
    ['inn', []], ['tavern', [0x59, 0x41, 0x20, 0x42, 0x31, 0x20, 0x1b, 0x43, 0x1b, 0x1b]], ['joke', []], ['quest', [0x59]], ['well', [0x59]], ['skill', [0x59]],
  ];
  for (const [svc, keys] of scripts) {
    it(`${svc}: a picture at every wait, the interpreter stops where the port stops`, () => {
      const st = Mm2Engine.newGame(world(), 3, { screen: 0 });
      run(st, { kind: 'visit', service: svc });
      let n = 0;
      for (let i = 0; st.mode === 'service' && i <= keys.length; i++) {
        const s = st.svc!;
        expect(s.gfx, `${svc} wait ${i}`).toBeTruthy();
        expect(s.gfxOk, `${svc} wait ${i}`).toBe(true);
        expect(textCells(s.gfx!)).toBeGreaterThan(3);
        n++;
        if (i < keys.length) run(st, { kind: 'svcKey', key: keys[i] });
      }
      expect(n).toBeGreaterThan(0);
    });
  }

  it('the interpreter run straight through ends with the same memory as the ported service (the bytes both write), and a changed key does not (null control)', () => {
    for (const [svc, keys] of [['temple', [0x59, 0x41, 0x20, 0x1b]], ['tavern', [0x59, 0x41, 0x20, 0x1b, 0x1b]], ['shop', [0x59, 0x41, 0x41, 0x20, 0x1b, 0x1b]]] as [string, number[]][]) {
      for (const alt of [false, true]) {
        const st = Mm2Engine.newGame(world(), 9);
        const a = st.mem.clone(), b = st.mem.clone();
        const left = [...keys];
        const io = { calls: [], key: () => { if (!left.length) throw new Error('more'); return left.shift()!; } };
        if (svc in SERVICE_ENTRY) runService(a, svc as ServiceName, io); else runService2(a, svc as Service2Name, io);
        const k2 = alt ? keys.map((k, i) => (i === 2 ? 0x42 : k)) : keys;
        const entry = svc in SERVICE_ENTRY ? SERVICE_ENTRY[svc as ServiceName] : SERVICE2_ENTRY[svc as Service2Name];
        const r = runPicture(world().exe!, b, entry, [], k2, world().strdat);
        expect(r.stop).toBe('done');
        // the bytes outside the text layer's (the window pools, the text cache, the str.dat buffer) that the port writes
        let diff = 0;
        for (let i = 0; i < a.win.length; i++) if (a.win[i] !== st.mem.win[i] && a.win[i] !== b.win[i]) diff++;
        if (!alt) expect(diff, svc).toBe(0); else if (svc === 'shop') expect(diff, svc).toBeGreaterThan(0);
      }
    }
  });

  it('a save inside a service keeps its screen; the reloaded game draws the same', () => {
    const st = Mm2Engine.newGame(world(), 4);
    run(st, { kind: 'visit', service: 'tavern' }, { kind: 'svcKey', key: 0x59 });
    const st2 = Mm2Engine.restore(world(), Mm2Engine.save(st));
    expect(JSON.stringify(st2.svc!.gfx)).toBe(JSON.stringify(st.svc!.gfx));
    run(st, { kind: 'svcKey', key: 0x41 }); run(st2, { kind: 'svcKey', key: 0x41 });
    expect(JSON.stringify(st2.svc?.gfx)).toBe(JSON.stringify(st.svc?.gfx));
    expect(st.mem.r8(g(-31218))).toBe(st2.mem.r8(g(-31218)));
  });

  it('explore commands (24.3): C, E, Q and a digit wait in the command mode with the routine\'s picture; E swaps two members; a save inside keeps the wait', () => {
    const names = (st: Mm2State) => Mm2Engine.view(st).party.map(p => p.name);
    for (const [k, keys] of [[0x43, [0x31, 0x1b]], [0x45, [0x31, 0x32, 0x1b]], [0x51, [0x1b]], [0x31, [0x1b]], [0x4d, [0x1b]]] as [number, number[]][]) {
      const st = Mm2Engine.newGame(world(), 3), n0 = names(st);
      run(st, { kind: 'command', key: k });
      expect(st.mode, k.toString(16)).toBe('command');
      expect(textCells(Mm2Engine.view(st).command!.gfx!)).toBeGreaterThan(3);
      const st2 = Mm2Engine.restore(world(), Mm2Engine.save(st));
      expect(st2.mode).toBe('command');
      for (const x of keys) { if (st.mode !== 'command') break; run(st, { kind: 'cmdKey', key: x }); run(st2, { kind: 'cmdKey', key: x }); }
      expect(st.mode).toBe('explore');
      expect(Buffer.from(st2.mem.win).equals(Buffer.from(st.mem.win))).toBe(true);
      if (k === 0x45) expect(names(st)).toEqual([n0[1], n0[0], ...n0.slice(2)]);
      else expect(names(st)).toEqual(n0);
    }
  });

  it('a blocked step (24.4): the game\'s message routine draws on the message line until the next command clears the flag', () => {
    const st = Mm2Engine.newGame(world(), 3);
    let shown = false;
    for (const t of [1, 1, -1]) {
      if (shown) break;
      run(st, { kind: 'turn', by: t as 1 });
      for (let i = 0; i < 16 && !shown; i++) {
        for (let j = 0; j < 6 && st.mode !== 'explore'; j++) run(st, st.mode === 'service' ? { kind: 'svcKey', key: j % 2 ? 0x1b : 0x4e } : { kind: 'answer', key: j % 2 ? 0x1b : 0x4e });
        const ev = run(st, { kind: 'move', dir: 'forward' });
        if (ev.some(e => e.what === 'blocked')) {
          const v = Mm2Engine.view(st);
          expect(v.line).toBeTruthy();
          expect(textCells(v.line!)).toBeGreaterThan(0);
          shown = true;
          run(st, { kind: 'turn', by: 1 });
          expect(Mm2Engine.view(st).line ?? null).toBeNull();
        }
      }
    }
    expect(shown).toBe(true);
  });
});
