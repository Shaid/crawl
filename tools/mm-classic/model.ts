/**
 * The MM classic presentation layer's view model (docs/mm-classic-ui-design.md section 2): one shape for Might and Magic I and II, filled by a pure per-title adapter
 * from the title engine's own `view()`. The layer draws only this; it never decides an outcome. `actions` lists every command legal now with its exact engine command,
 * and keys and clicks both resolve through it (`dispatch.ts`), so a click can do nothing a key cannot.
 */
export type Title = 'mm1' | 'mm2';
export type Mode = 'explore' | 'prompt' | 'battle' | 'service' | 'chest' | 'message' | 'over' | 'front';

export interface MmItemRef { id: number; name: string; charges?: number; flags?: number; cursed?: boolean; /** the slot in the member's six (equipped / backpack), when the title has fixed slots */ slot?: number }

export interface MmMember {
  slot: number; name: string;
  /** title-native numbering; labels come from the title's own tables */
  cls: number; race: number; sex: number; align: number;
  level: number; xp: number; age?: number;
  /** 7 entries in the layer's fixed order: might, intellect, personality, endurance, speed, accuracy, luck */
  stats: { cur: number[]; base?: number[] };
  hp: number; maxHp: number; sp: number; maxSp: number; spellLevel?: number;
  gold: number; gems: number; food: number; ac: number;
  cond: { raw: number; flags: string[] };
  equipped: MmItemRef[]; pack: MmItemRef[];
  spells: number[];
  hireling?: boolean;
}

export interface MmMonsterRef { id: number; name: string; art: { title: Title; picture: number } }

export interface MmPrompt {
  kind: 'encounter' | 'yesno' | 'choice' | 'member' | 'key' | 'text';
  text: string[];
  encounter?: { surprise: number; count: number; monsters: MmMonsterRef[] };
}

export interface MmBattle {
  round: number;
  monsters: (MmMonsterRef & { slot: number; hp?: number; status: number })[];
  queued: number;
  /** the member whose order the layer is taking (UI state echoed by the adapter) */
  actor: number | null;
  orders: (unknown | null)[];
}

export interface MmService {
  kind: 'shop' | 'smith' | 'inn' | 'temple' | 'training' | 'tavern' | 'guild' | 'other';
  screen: string;
  member: number | null;
  message: string | null;
  stock?: (MmItemRef & { price: number })[];
  offers?: { id: string; label: string; price?: number }[];
}

export interface MmText { tick: number; text: string }

/** an icon id for the remaster's command bar (phase A2); original mode shows the title's own labels */
export type IconId = string;

export interface MmAction {
  /** stable, layer-wide id ('move.forward', 'turn.left', 'prompt.attack', 'battle.round', 'service.key.A', ...) */
  id: string;
  /** the exact engine command a key and a click both send; null = a UI-only action (select a member, queue an order, toggle a panel) */
  cmd: unknown | null;
  member?: number;
  target?: { kind: 'monster' | 'member' | 'item' | 'slot'; index: number };
  /** the title's own keys for it (DOM `KeyboardEvent.code`), original mode */
  keys: string[];
  label: string;
  icon?: IconId;
}

export interface MmClassicView {
  title: Title;
  tick: number;
  mode: Mode;
  pose: { screen: number; x: number; y: number; facing: 0 | 1 | 2 | 3 };
  area: { outdoor: boolean };
  ahead: { code: number; blocked: boolean; locked: boolean };
  clock: { day: number; year?: number; sub?: number };
  party: MmMember[];
  selected: number;
  prompt: MmPrompt | null;
  battle: MmBattle | null;
  service: MmService | null;
  loot: MmItemRef[];
  messages: MmText[];
  actions: MmAction[];
  gameOver: boolean;
}
