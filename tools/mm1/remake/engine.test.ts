/**
 * The MM1 engine (tools/mm1/remake/engine.ts) on the user's own files (skips cleanly without data/mm1/dosega): loading, party formation, walking,
 * an encounter through the greeting into a battle fed the game's own keys, save / restore, and the replay property the prompts rely on
 * (feeding keys one at a time equals one run of the verified round driver with the whole script).
 */
import { describe, expect, it } from 'vitest';
import { Mm1Engine, mm1Oracle, type Mm1State, type Mm1Event } from './engine';
import { Mm1Mem, image, member, PARTY_COPY, PARTY_STRIDE } from './image';
import { rtRun, RT } from './runtime';
import { haveRetail, retailFiles } from './node-files';

const d = haveRetail() ? describe : describe.skip;

d('MM1 engine (retail data)', () => {
  const files = haveRetail() ? retailFiles() : null;
  const world = files ? Mm1Engine.load(files, 'dosega') as ReturnType<typeof Mm1Engine.load> & object : null;
  const fresh = (seed = 7) => Mm1Engine.newGame(world as any, seed);

  it('detects the install', () => {
    expect(Mm1Engine.detect(files!)?.engine).toBe('mm1');
  });
  it('forms the party in its own copies at DS:0x45FC + 0x80*i and starts in Sorpigal', () => {
    const st = fresh();
    const v = Mm1Engine.view(st);
    expect(v.party.length).toBeGreaterThan(0);
    for (let i = 0; i < v.party.length; i++) expect(member(st.mem, i)).toBe(PARTY_COPY + PARTY_STRIDE * i);
    expect(v.pose.slug).toBe('sorpigal');
    expect([v.pose.x, v.pose.y, v.pose.facing]).toEqual([8, 3, 0]);
  });
  it('walks and turns through the verified Step', () => {
    const st = fresh();
    const ev = Mm1Engine.step(st, [{ kind: 'turn', dir: 'right' }, { kind: 'turn', dir: 'left' }, { kind: 'move', dir: 'forward' }]);
    expect(ev.some(e => e.what === 'moved' || e.what === 'blocked')).toBe(true);
    expect(Mm1Engine.view(st).pose.facing).toBe(0);
  });
  it('an encounter reaches the greeting, A starts the battle, the battle ends by the game\'s own keys', () => {
    const st = fresh(11);
    Mm1Engine.step(st, [{ kind: 'encounter' }]);
    expect(Mm1Engine.view(st).mode).toBe('greeting');
    let ev: Mm1Event[] = Mm1Engine.step(st, [{ kind: 'key', key: 0x41 }]);
    for (let i = 0; i < 400 && Mm1Engine.view(st).mode === 'battle'; i++) {
      const site = Mm1Engine.view(st).site;
      const key = site === 'command' ? (i % 7 === 6 ? 0x42 : 0x41) : 0x41;
      ev = Mm1Engine.step(st, [{ kind: 'key', key }]);
      if (ev.some(e => e.what === 'refused')) Mm1Engine.step(st, [{ kind: 'key', key: 0x42 }]);
    }
    // round 5: the victory pause is a frame of the shell's playback (round 4 held it until a key); a lost battle is the game's death screen
    expect(['explore', 'over', 'event']).toContain(Mm1Engine.view(st).mode);
  });
  it('round 4: the battle runs from the image; feeding it key by key equals one run with the whole script (picture included)', () => {
    mm1Oracle.image = true;       // the image path (the driver's own parity is battle-driver.test.ts)
    try { roundFour(); } finally { mm1Oracle.image = false; }
  });
  const roundFour = () => {
    const keys = [0x41, 0x41, 0x42, 0x41, 0x41, 0x42, 0x41];
    const st = fresh(23);
    // the state before the command (the engine continues its run at each key wait; one run from here with every key must give the same)
    const m = st.mem.clone(), video = st.video.clone();
    Mm1Engine.step(st, [{ kind: 'encounter' }]);
    expect(Mm1Engine.view(st).mode).toBe('greeting');
    expect(st.event?.kind).toBe('greeting');
    const given: number[] = [], polls: number[] = [];
    for (const k of keys) { if (!['greeting', 'battle'].includes(Mm1Engine.view(st).mode)) break; const p = (k * 37 + given.length * 101) & 0x3ff; Mm1Engine.step(st, [{ kind: 'key', key: k, polls: p }]); given.push(k); polls.push(p); }
    if (!['greeting', 'battle'].includes(Mm1Engine.view(st).mode)) return;
    rtRun(m, RT.ENCOUNTER, { keys: given, polls, set: 6, files: { maze: files!.read('MAZEDATA.DTA')!, ovr: n => files!.read(n) ?? undefined }, roster: new Uint8Array(0x900), video, pix: { wallpix: files!.read('WALLPIX.DTA')!, monpix: files!.read('MONPIX.DTA')! } });
    expect(Buffer.from(m.ds).equals(Buffer.from(st.mem.ds))).toBe(true);
    for (let p = 0; p < 4; p++) expect(Buffer.from(video.planes[p]).equals(Buffer.from(st.video.planes[p]))).toBe(true);
  };
  it('save / restore round-trips mid-battle and plays on identically', () => {
    const st = fresh(5);
    Mm1Engine.step(st, [{ kind: 'encounter' }, { kind: 'key', key: 0x41 }]);
    const bytes = Mm1Engine.save(st);
    const st2: Mm1State = Mm1Engine.restore(world as any, bytes);
    expect(Mm1Engine.view(st2)).toEqual(Mm1Engine.view(st));
    const cmds = [{ kind: 'key' as const, key: 0x41 }, { kind: 'key' as const, key: 0x42 }];
    expect(JSON.stringify(Mm1Engine.step(st2, cmds))).toBe(JSON.stringify(Mm1Engine.step(st, cmds)));
  });
  it('the flat image addresses DS and CS as the ports do', () => {
    const m = Mm1Mem.fromImage(image(files!.read('MM.EXE')!));
    const img = image(files!.read('MM.EXE')!);
    expect(m.r8(0)).toBe(img[0x107b0]);
    expect(m.r8(0x10000 + 0x9736)).toBe(img[0x9736]);
  });
});
