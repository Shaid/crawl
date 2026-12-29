/** EOB3's registration for the generic shell. Register with one line in tools/remake/engines.ts. Needs `npm run eotb3:extract`. */
import type { EngineEntry } from '../../remake/registry.ts';
import { makeEotb3Engine, type Eotb3Event } from './engine.ts';
import { parsePack, type PackFile } from './pack.ts';
import { eotb3View } from './view-factory.ts';

export const eotb3Entry: EngineEntry = {
  id: 'eotb3',
  title: 'Eye of the Beholder III (DOS), the game\'s own scripts',
  dataDirs: ['eotb3/dosvga'],
  assetBase: '/assets/eotb3/dosvga/engine',
  engine: makeEotb3Engine(null),
  async bind(assets) {
    const j = await assets.json<PackFile>('game.json');
    return makeEotb3Engine(j ? parsePack(j) : null);
  },
  hints: {
    help: 'Play with the mouse, as on DOS. The second line of the menu lists the saved games; the first is the ready-made party. The third line makes a party of your own (Escape on its first screen goes back); the fourth takes over a party of the second game: your saved game the export found, or a save slot of the second game\'s remake here (press its button under the picture first). Music needs `npm run eotb3:sound`. No introduction.',
    describeEvent: (e: Eotb3Event) => (e.type === 'note' ? e.text : e.type === 'missing' ? `(not yet in the remake: ${e.name})`
      : e.type === 'error' ? `The game's program stopped: ${e.text}` : /chgen/i.test(e.name) ? 'The character maker.' : '(another program was asked for; the game starts again)'),
    viewFactory: eotb3View,
  },
};
