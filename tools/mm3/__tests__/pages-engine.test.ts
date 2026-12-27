/** The information screen and the quick reference in the engine: they wait for any key and change nothing. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, viewOf, type Mm3State, type WorldJson } from '../remake/engine';
import { keyCommand } from '../remake/longplay';
import { EXE } from './retail';

const json = 'public/assets/mm3/amiga/engine/world.json';
const present = existsSync(EXE) && existsSync(json);

describe.skipIf(!present)('mm3 remake: the information screen and the quick reference', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(json, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));

  it('open from the panel and from a member\'s page, close on a key, and leave the game as it was', async () => {
    const st = engine.newGame(await engine.load(files, 'amiga'), 11) as Mm3State;
    const code = (n: number) => engine.step(st, [{ kind: 'fight', code: n }]);
    const kind = () => viewOf(st).screen?.kind;
    const saved = () => new TextDecoder().decode(engine.save(st));
    const all = () => {
      for (const [open, name] of [[73, 'info'], [81, 'reference'], [7, 'info'], [8, 'reference']] as const) {
        code(open);
        expect(kind(), `code ${open}`).toBe(name);
        const cmd = keyCommand(viewOf(st), 'Space');
        expect(cmd).not.toBeNull();
        engine.step(st, [cmd!]);
        expect(viewOf(st).screen).toBeNull();
      }
    };
    // the first time, the value routines leave their working bytes behind (the program's do too); after that nothing moves
    all();
    const before = saved();
    all();
    expect(saved()).toBe(before);
    code(202);
    expect(kind()).toBe('page');
    const q = keyCommand(viewOf(st), 'KeyQ');
    engine.step(st, [q!]);
    expect(kind()).toBe('reference');
    code(13);
    expect(kind()).toBe('page');
  });
});
