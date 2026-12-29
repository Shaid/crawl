/**
 * A party carried from one remake to the next through the shell's saves: a save of the first game's engine is taken
 * over in the second's new-game screens, and a save of the second's is read by the third's menu. On the user's files
 * (skipped without them); no name or number of theirs is written down, only compared.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine.ts';
import { makeEotb1Engine } from '../../eotb/remake/engine.ts';
import { graphics, levelFiles, readPaks } from '../../eotb/remake/extract.ts';
import { parseGfx as parseGfx1 } from '../../eotb/remake/levels.ts';
import { eotb1PartyFile } from '../../eotb/remake/party-file.ts';
import { makeEotb3Engine, type State } from '../../eotb3/remake/engine.ts';
import { parsePack, type PackFile } from '../../eotb3/remake/pack.ts';
import { makeEotb2Engine, type Eotb2State } from '../remake/engine.ts';
import { extract } from '../remake/extract.ts';
import { parseGfx, parseLevels } from '../remake/shell-entry.ts';
import { eotb2PartyFile, partyNames } from '../remake/party-file.ts';
import { CH } from '../items.ts';
import { eob1Members } from '../transfer.ts';

const DIR1 = resolve('data/eotb/dosvga'), DIR2 = resolve('data/eotb2/dosvga');
const PACK3 = 'public/assets/eotb3/dosvga/engine/game.json';
const have = existsSync(join(DIR1, 'EOB.EXE')) && existsSync(join(DIR2, 'START.EXE'));
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

describe.skipIf(!have)('a party carried from remake to remake', () => {
  const files2 = { has: (n: string) => existsSync(join(DIR2, n)), size: () => 1, names: () => [], read: (n: string) => (existsSync(join(DIR2, n)) ? new Uint8Array(readFileSync(join(DIR2, n))) : undefined) };

  /** the second game's extraction, in a directory of its own for as long as it takes to read it */
  const engine2 = () => {
    const out = mkdtempSync(join(tmpdir(), 'eotb2-chain-'));
    extract(DIR2, out);
    const e = makeEotb2Engine(parseLevels(JSON.parse(readFileSync(join(out, 'levels.json'), 'utf8'))), parseGfx(JSON.parse(readFileSync(join(out, 'gfx.json'), 'utf8'))));
    rmSync(out, { recursive: true, force: true });
    return e;
  };

  /** a save of the first engine with its labelled stand-in party, or the user's saved one where there is one */
  const firstSave = async () => {
    const paks = readPaks(DIR1), e = makeEotb1Engine(levelFiles(paks), parseGfx1(graphics(paks))), names = ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'];
    const world = await e.load(fileSetFromMap(new Map(names.map(n => [n, new Uint8Array(readFileSync(join(DIR1, n)))]))), 'dosvga');
    return e.save(e.newGame(world, 1, { party: 'stand-in' }));
  };

  async function second() {
    const file = eotb1PartyFile(await firstSave())!;
    expect(file).not.toBeNull();
    const engine = engine2();
    const world = await engine.load(files2, 'dosvga'), st = engine.newGame(world, 1) as Eotb2State;
    const press = (x: number, y: number) => engine.step(st, [{ kind: 'press', x, y }]);
    press(160, 120);                                             // the third answer of the first question
    expect(engine.view(st).create!.at).toBe('source');
    engine.step(st, [{ kind: 'offer', offers: [{ label: 'Slot a', save: b64(file) }] }]);
    // the offers are the front end's: a save of this game holds the screen, not them
    expect(new TextDecoder().decode(engine.save(st))).not.toContain(b64(file).slice(0, 200));
    const own = world.first ? 1 : 0;
    press(160, 64 + 12 * own);                                   // the slot
    const who = eob1Members(file).filter(m => m.present).map(m => m.name);
    expect(who.length).toBeGreaterThanOrEqual(4);
    const marked = engine.view(st).create!.lines;
    expect(marked.slice(0, who.length).map(l => l.text.slice(2))).toEqual(who);
    press(160, 64 + 12 * who.length);                            // take four
    return { engine, world, st, who };
  }

  it('the second game takes four members of a slot of the first, with what they carry', async () => {
    const { engine, world, st, who } = await second();
    expect(st.create).toBeNull();
    expect(st.members).toBe('transferred');
    const file = eotb2PartyFile(engine.save(st))!;
    expect(partyNames(file)).toEqual(who.slice(0, 4));
    expect([4, 5].map(c => st.g.u8(CH.records + CH.size * c + CH.flags) & 1)).toEqual([0, 0]);
    expect(st.g.u16(CH.records + CH.inventory + 4)).toBeGreaterThan(0);
    const back = engine.restore(world, engine.save(st));
    expect(partyNames(eotb2PartyFile(engine.save(back))!)).toEqual(partyNames(file));
  });

  it('refuses what is no party: another game\'s save, and one still being made', async () => {
    const one = await firstSave();
    expect(eotb2PartyFile(one)).toBeNull();
    const engine = engine2();
    const making = engine.newGame(await engine.load(files2, 'dosvga'), 1);
    expect(eotb2PartyFile(engine.save(making))).toBeNull();
    expect(eotb1PartyFile(engine.save(making))).toBeNull();
  });

  it.skipIf(!existsSync(PACK3))('the third game takes the second\'s party through its menu\'s fourth line', async () => {
    const two = await second(), file = eotb2PartyFile(two.engine.save(two.st))!;
    const e = makeEotb3Engine(parsePack(JSON.parse(readFileSync(PACK3, 'utf8')) as PackFile));
    const s = e.newGame(e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>, 1) as State;
    const click = (x: number, y: number) => {
      e.step(s, [{ kind: 'mouse', x, y }, { kind: 'mouse', x, y, button: 'left', down: true }, { kind: 'mouse', x, y, button: 'left', down: false }]);
      for (let i = 0; i < 30; i++) e.step(s, []);
    };
    for (let i = 0; i < 100; i++) e.step(s, []);
    e.step(s, [{ kind: 'party-file', file: b64(file) }]);
    expect(Buffer.from(e.view(s).partyFile!).equals(Buffer.from(file))).toBe(true);
    click(160, 133);
    for (let i = 0; i < 200; i++) e.step(s, []);
    click(160, 162);
    for (let i = 0; i < 200; i++) e.step(s, []);
    expect(s.stopped).toBeNull();
    // the names as the third game's own objects hold them
    const sys = s.host.sys, pc = s.world.classes.find(c => c.name === 'PC')!, at = pc.exportedVars.get('B:name')!;
    const names = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      if (sys.classOf(i) !== pc.number) continue;
      const m = sys.staticsOf(i)!.subarray(sys.staticBase(pc.number) + at), end = m.indexOf(0);
      names.add(String.fromCharCode(...m.subarray(0, end)).toLowerCase());
    }
    for (const n of two.who.slice(0, 4)) expect(names.has(n.toLowerCase())).toBe(true);
  }, 120_000);
});
