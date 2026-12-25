/** Registry entry for the shell. Register with one line in tools/remake/engines.ts. */
import type { EngineEntry } from '../../remake/registry.ts';
import { makeEngine } from './engine.ts';
import type { StoredScript } from './machine.ts';
import { isharView } from './view-factory.ts';

export const isharEntry: EngineEntry = {
  id: 'ishar',
  title: 'Ishar: Legend of the Fortress',
  dataDirs: ['ishar/amigaaga'],
  assetBase: '/assets/ishar/amigaaga',
  engine: makeEngine(),
  async bind(assets) {
    const stored = await assets.json<{ scripts: Record<string, StoredScript> }>('vm/scripts.json');
    return makeEngine(stored?.scripts);
  },
  hints: {
    help: 'Play with the mouse, as on the Amiga; number keys choose in the first menu.',
    describeEvent: (e: { t: string; why?: string }) => (e.t === 'halted' ? `The script VM stopped: ${e.why}` : null),
    viewFactory: isharView,
  },
};
