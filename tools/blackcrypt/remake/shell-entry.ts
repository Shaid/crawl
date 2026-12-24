/**
 * Black Crypt's registration for the generic shell (tools/remake): data directory, engine factory (binds the rules tables), key map, HUD and event text.
 * The walker-page hook (`browser.ts`) uses the same entry, so both front ends drive the engine identically.
 */
import { BcEngine, describeEvent, type BcRulesData, type BcView, type BcEvent } from './engine';
import { DEFAULT_KEYMAP } from './play-loop';
import type { EngineEntry, AssetAccess } from '../../remake/registry';
import type { RegionLists } from '../rules-input';
import { plateMatcher } from '../rules-plate';
import { BANNER_Y } from './messages';

const QUIET = new Set(['step-party', 'ramp', 'sfx', 'msfx', 'wipe']);   // the sound notes go to the audio layer (sound.ts)

export const bcHud = (v: BcView): string[] => {
  const ahead = v.ahead.monsters.length ? `ahead: ${v.ahead.monsters.length} monster(s)` : '';
  return [
    `map ${v.map}  tick ${v.tick}  (${v.pose.x},${v.pose.y}) ${'NESW'[v.pose.facing]}  ${ahead}${v.gameOver ? '  GAME OVER' : ''}`,
    ...v.party.map(p => ` ${p.name.padEnd(10)} L${p.level} ${String(p.hp).padStart(3)}/${String(p.maxHp).padEnd(3)} ${p.alive ? '' : 'DEAD'} [${p.spells.join(' ') || '-'}]`),
  ];
};

/** the rules tables: committed vectors (no retail data) + the generated spell-book tables when the asset pipeline has produced them */
export async function bcEngine(assets: AssetAccess) {
  const V = (await import('../rules_oracle/vectors.json')).default as unknown as { tables: BcRulesData['tables']; weaponBase: BcRulesData['weaponBase']; aiScripts: BcRulesData['scripts'] };
  const text = await assets.json<{ strings: Record<string, string> }>('data/messages.json');
  const rt = await assets.json<{ plate?: Parameters<typeof plateMatcher>[0]; spellBook?: BcRulesData['spells']; plaqueText?: BcRulesData['plaqueText']; sound?: BcRulesData['sound']; monsterFx?: BcRulesData['monsterFx'] }>('data/rules-tables.json');
  return BcEngine.withRules({ tables: V.tables, weaponBase: V.weaponBase, scripts: V.aiScripts, spells: rt?.spellBook, plaqueText: rt?.plaqueText, sound: rt?.sound, monsterFx: rt?.monsterFx, ...(rt?.plate && text ? { plateMatch: plateMatcher(rt.plate, text.strings) } : {}) });
}

/** the input region lists the asset pipeline exported from the user's S_2 (rules-tables.json `inputRegions`, game-rules 17); null when it has not run */
export async function fetchRegionLists(assetBase: string): Promise<RegionLists | null> {
  try { const r = await fetch(`${assetBase}/data/rules-tables.json`); if (!r.ok) return null; return ((await r.json()) as { inputRegions?: RegionLists }).inputRegions ?? null; } catch { return null; }
}

export const bcEntry: EngineEntry = {
  id: 'blackcrypt',
  title: 'Black Crypt (Amiga)',
  dataDirs: ['blackcrypt/amiga'],
  assetBase: '/assets/blackcrypt/amiga',
  engine: BcEngine,
  bind: assets => bcEngine(assets),
  hints: {
    keymap: DEFAULT_KEYMAP,
    help: 'Game keys (one step per press, the game\'s key gate): cursor keys move and strafe, Del / Insert (Help) turn, F1-F4 inventory, Esc game menu. Mouse: click a door switch, lock or lever in the view; right-click empty space = inventory / back. Convenience (hold to repeat): W/S/A/D move and strafe, Q/E turn, O open door, Space or 1-4 attack. Spell keys are in the walker page only. F9: enhanced inventory and map on or off.',
    describeEvent: (e: BcEvent, st?: { names?: string[] }) => (QUIET.has(e.what) ? null : `${e.tick} ${describeEvent(e, st?.names)}`),
    hud: bcHud,
    regions: { PAL: 160, NTSC: 1000 / 6 },
    viewUrl: '/tools/walker/index.html?game=blackcrypt&play=1',
    viewFactory: async ctx => (await import('./view-factory')).createBcView(ctx),
    viewHeight: BANNER_Y + 8,   // the message line under the picture (messages.ts)
  },
};
