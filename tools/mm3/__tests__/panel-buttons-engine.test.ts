/** Bash, Dismiss, View and Map in the engine and on the shell's picture (the user's files; skipped without them). `MM3_SHOTS=<dir>` writes the pictures as PPM files. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { MAP_LIST, seen } from '../automap';
import { makeMm3Engine, putOnMap, viewOf, type Mm3Event, type Mm3State, type WorldJson } from '../remake/engine';
import { keyCommand } from '../remake/longplay';
import { prepare } from '../paint';
import { CHAR0, CHAR_SIZE } from '../rules';
import { g } from '../rules-mem';
import { MOVE, setWall, W, wallAt } from '../walk';
import { openView } from './view-host';
import { EXE } from './retail';

const json = 'public/assets/mm3/amiga/engine/world.json', dos = 'public/assets/mm3/dosvga/engine/map.json';
const present = existsSync(EXE) && existsSync(json);
const SHOTS = process.env.MM3_SHOTS;

describe.skipIf(!present)('mm3 remake: the panel\'s other buttons', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(json, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const start = async (map = 1) => {
    const st = engine.newGame(await engine.load(files, 'amiga'), 11) as Mm3State;
    st.title = false;
    if (map !== 1) putOnMap(st, map);
    return st;
  };
  const press = (st: Mm3State, code: string) => {
    const cmd = keyCommand(viewOf(st), code);
    expect(cmd, code).not.toBeNull();
    return engine.step(st, [cmd!]) as Mm3Event[];
  };
  const saved = (st: Mm3State) => Buffer.from(engine.save(st) as Uint8Array).toString();
  const count = (st: Mm3State) => st.m.r8(g(W.count));
  const hp = (st: Mm3State, i: number) => (st.m.r16(g(CHAR0) + i * CHAR_SIZE + 0x126) << 16) >> 16;
  const at = (st: Mm3State) => [st.m.r8(g(W.x)), st.m.r8(g(W.y))] as [number, number];
  /** what a picture looks like in both sets */
  const shoot = async (st: Mm3State, name: string) => {
    if (!SHOTS) return;
    for (const art of existsSync(dos) ? ['amiga', 'vga'] : ['amiga']) {
      const host = await openView(engine, st, `?mm3start=town&mm3art=${art}`);
      for (let i = 0; i < 5; i++) { host.step(); await new Promise(r => setTimeout(r, 20)); }
      const rgba = host.picture(), out = Buffer.alloc(64000 * 3);
      for (let i = 0; i < 64000; i++) for (let k = 0; k < 3; k++) out[3 * i + k] = rgba[4 * i + k]!;
      writeFileSync(`${SHOTS}/${name}-${art}.ppm`, Buffer.concat([Buffer.from('P6 320 200 255\n'), out]));
      host.surface.dispose();
    }
  };
  /** every member can draw maps and knows directions, as the program's skill bytes have it */
  const skilled = (st: Mm3State) => { for (let i = 0; i < count(st); i++) for (const k of [4, 6]) st.m.w8(g(CHAR0) + i * CHAR_SIZE + 0x27 + k, 1); };

  it('Bash: a wall ahead hurts two members, a weak one gives way; open ground is a step', async () => {
    const st = await start(), { m } = st;
    // a wall of our own ahead (8 = nothing passes), and no say of the map's about how hard it holds
    const face = (kind: number) => setWall(m, ...at(st), m.r8(g(W.facing)), kind);
    const ahead = () => wallAt(m, ...at(st), m.r16(g(-0x32fa) + 2 * m.r8(g(W.facing))));
    for (const d of [0x31b, 0x31c, 0x31d]) m.w8(g(-0xde) + d, 250);
    face(9);
    const was = [hp(st, 0), hp(st, 1), hp(st, 2)], place = at(st);
    const out = press(st, 'KeyB');
    expect(out).toContainEqual({ type: 'sound', n: 0x19 });
    expect([hp(st, 0), hp(st, 1), hp(st, 2)]).toEqual([was[0]! - 2, was[1]! - 2, was[2]]);
    expect(ahead()).not.toBe(0);
    expect(viewOf(st).splats.list).toEqual([{ kind: 'hurt', who: 0, frame: 0 }, { kind: 'hurt', who: 1, frame: 0 }]);
    await shoot(st, 'bash');
    for (const d of [0x31b, 0x31c, 0x31d]) m.w8(g(-0xde) + d, 1);
    face(9);
    press(st, 'KeyB');
    expect(at(st)).toEqual(place);
    // kind 5, which nothing keeps a step from
    expect([ahead(), wallAt(m, ...at(st), m.r16(g(W.mask + 0x58 * m.r8(g(W.facing)) + 4))) >> m.r16(g(W.shift + 0x58 * m.r8(g(W.facing)) + 4))]).toEqual([0, 5]);
    face(0);
    if (ahead() === 0) { press(st, 'KeyB'); expect(at(st)).not.toEqual(place); }
  });

  it('Dismiss: asks who, or refuses; the member is gone and stays gone in a saved game', async () => {
    const st = await start(), { m } = st, n = count(st);
    const names = viewOf(st).party.map(p => p.name);
    m.w8(g(-0xde) + 0x30f, 0);
    press(st, 'KeyX');
    expect(viewOf(st).ask!.kind).toBe('key');
    await shoot(st, 'dismiss-refused');
    press(st, 'Space');
    expect([viewOf(st).ask, count(st)]).toEqual([null, n]);
    m.w8(g(-0xde) + 0x30f, 1);
    press(st, 'KeyX');
    expect(viewOf(st).ask!.kind).toBe('pick');
    expect(viewOf(st).shown.boxes!.length).toBe(1);
    await shoot(st, 'dismiss');
    press(st, 'Escape');
    expect([viewOf(st).ask, count(st)]).toEqual([null, n]);
    press(st, 'KeyX');
    const back = engine.restore(st.world, engine.save(st)) as Mm3State;
    // a member who is not there is not taken; the program's F keys and the digits both choose
    press(back, 'F8');
    expect(viewOf(back).ask!.kind).toBe('pick');
    press(back, 'F2');
    expect(viewOf(back).party.map(p => p.name)).toEqual(names.filter((_, i) => i !== 1));
    const again = engine.restore(back.world, engine.save(back)) as Mm3State;
    expect(viewOf(again).party.map(p => p.name)).toEqual(names.filter((_, i) => i !== 1));
  });

  it('Map: nothing is marked without the skill; with it the squares walked on show', async () => {
    const st = await start(), { m } = st;
    const items = (s: Mm3State) => viewOf(s).shown.boxes![0]!.lists![MAP_LIST]!;
    for (let i = 0; i < count(st); i++) m.w8(g(CHAR0) + i * CHAR_SIZE + 0x27 + 4, 0);
    m.bytes.fill(0, 0x7ffe - 0xde + 0x320, 0x7ffe - 0xde + 0x340);
    press(st, 'Space');
    expect(seen(m, ...at(st))).toBe(false);
    skilled(st);
    press(st, 'Space');
    expect(seen(m, ...at(st))).toBe(true);
    for (const k of ['KeyW', 'KeyW', 'KeyQ', 'KeyW', 'KeyW', 'KeyE', 'KeyW']) { if (viewOf(st).ask) press(st, 'Escape'); else press(st, k); }
    if (viewOf(st).ask) press(st, 'Escape');
    const before = saved(st);
    press(st, 'KeyM');
    expect(viewOf(st).ask!.kind).toBe('key');
    expect(items(st).filter(t => t.frame === 0).length).toBeGreaterThan(1);
    await shoot(st, 'map');
    press(st, 'Space');
    expect(viewOf(st).ask).toBeNull();
    expect(saved(st)).toBe(before);
  });

  it('View: pages of the user\'s notes, any key turns them, nothing changes', async () => {
    const st = await start();
    viewOf(st);                                       // the first look writes the panel's own marks
    const before = saved(st);
    press(st, 'KeyV');
    let pages = 0;
    while (viewOf(st).ask && pages < 9) { expect(viewOf(st).shown.boxes!.length).toBe(1); await shoot(st, `notes${pages}`); press(st, 'Space'); pages++; }
    expect(pages).toBeGreaterThan(1);
    expect(saved(st)).toBe(before);
  });

  it('the Wizard Eye shows its little map, indoors and out, and not in a fight', async () => {
    for (const map of [1, 45]) {
      const st = await start(map);
      expect(viewOf(st).eye).toBeNull();
      st.m.w8(g(-0x165e), 1);
      expect(viewOf(st).eye!.lists![MAP_LIST]!.length).toBeGreaterThan(20);
      await shoot(st, `eye${map}`);
      st.m.w8(g(-0x104a), 2);
      expect(viewOf(st).eye).toBeNull();
    }
  });

  it('the frame\'s figures move while something is up, and the gems follow the protections', async () => {
    const st = await start(), { m } = st;
    expect(viewOf(st).frame.border.length).toBe(1);
    m.w8(g(-0x1660), 1);
    m.w16(g(-0x1322), 20);
    skilled(st);
    const { border } = viewOf(st).frame;
    expect(border.length).toBe(12);
    expect(new Set(border.map(l => l[4]!.frame)).size).toBe(12);
    expect(border[0]!.slice(-4).map(i => i.frame)).toEqual([0, 3, 5, 7]);
    await shoot(st, 'border');
  });

  it('an empty picture is left out, mirrored or not (it used to hang the mirroring)', () => {
    for (const flags of [0x8000, 0x8001, 0x4001, 1]) expect(prepare(new Uint8Array(64), 3, flags, new Uint8Array(0x1800))).toBeNull();
  });

  it('a member who cannot act is refused at a locked door, and it asks again', async () => {
    const st = await start(), { m } = st;
    st.m.w8(g(CHAR0) + 0x113 + 13, 1);                       // the first member is down
    // any square's lock asks through the same picker; the walk's own is reached from a door of ours
    const face = m.r8(g(W.facing));
    let asked = false;
    for (const kind of [10, 12, 14, 9, 11, 13, 15]) {
      setWall(m, ...at(st), face, kind);
      engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
      if (viewOf(st).ask?.kind === 'pick') { asked = true; break; }
      if (viewOf(st).ask) press(st, 'Escape');
    }
    expect(asked).toBe(true);
    await shoot(st, 'lock');
    press(st, 'Digit1');
    expect(viewOf(st).ask!.kind).toBe('key');
    await shoot(st, 'lock-refused');
    press(st, 'Space');
    expect(viewOf(st).ask!.kind).toBe('pick');
    press(st, 'Escape');
    expect(viewOf(st).ask).toBeNull();
  });
});
