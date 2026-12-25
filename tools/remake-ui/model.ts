/**
 * The common game view (docs/remake-game-view-plan.md section 1): one description of "what the player sees and may do now" that every title's adapter fills from its own
 * engine view, and that the shared screens (`screens/`) draw. Types only, no imports: this layer knows no game. It is derived every time and never saved.
 *
 * Rules an adapter keeps:
 *  - hidden information (what the original game does not show at that moment) is left OUT of the model unless the adapter was built with assist on, so a shared screen cannot
 *    leak it by mistake;
 *  - text comes from the user's files at run time or is remake wording; `null` when there is neither;
 *  - a value that is not known is absent, never guessed: a screen hides a component whose data is absent.
 *
 * Adding an optional field does not bump `GAME_VIEW_VERSION`; a rename or a change of meaning does (`check.ts` refuses another version).
 */
export const GAME_VIEW_VERSION = 1;

/** Text from the user's files at run time, or a remake label; never committed retail text. */
export interface Label { id: number; text: string | null }
/** Art the back end resolves by name (`artSrc`); `w` x `h` is the size shown in the game's own pixels, from (`x`, `y`) of the frame (default its corner). The title registers the atlas. */
export interface ArtRef { atlas: string; frame: string; w: number; h: number; x?: number; y?: number }
/** `max` absent = no maximum known. `coarse`: the original shows a bar only, so a screen draws no number */
export interface Gauge { key: string; label: string; cur: number; max?: number; coarse?: boolean; /** a percentage: written as one */ pct?: boolean }

export interface CharView {
  /** title-native index, stable for the session (Black Crypt 0..3 = class slot) */
  id: number;
  /** display position now (Black Crypt's formation; party order elsewhere) */
  pos: number;
  name: string;
  cls: Label; race?: Label;
  level: number; xp?: number;
  hp: Gauge;
  /** sp, food, water, energy, stamina: whatever the title has and shows */
  gauges: Gauge[];
  /** the title's own order and count */
  stats: { key: string; label: string; cur: number; base?: number; max?: number; /** the original marks it as lowered / raised */ shift?: 'low' | 'high' }[];
  ac?: number | number[];
  /** decoded by the adapter, remake wording */
  conditions: { key: string; label: string; icon?: string }[];
  alive: boolean; able?: boolean;
  portrait?: ArtRef;
  /** what this character holds, the left hand first, then the right (weapon) hand; `busy` = the hand has just acted (real-time titles) */
  hands?: HandView[];
  /** the one who does world actions now (absent = the title has no such rule), and the action that makes it this one */
  active?: boolean; activate?: string;
  /** the action that picks this character for changing places; `moving` = picked, the next press names the other */
  move?: string; moving?: boolean;
  /** the title shows damage just taken: the number, and the picture it puts in the portrait's place */
  hurt?: { amount: number; art?: ArtRef };
  /** the small signs the title draws beside a character (spells at work, ...) */
  badges?: { key: string; label: string; icon?: ArtRef; action?: string }[];
  /** the action that makes this character the one shown (inventory / sheet) */
  select?: string;
  /** a sign for a title without portraits (an icon of the kit: the class) */
  emblem?: string;
  /** the title asks for a member now, and `select` answers with this one */
  asked?: boolean; /** the title's own cursor is on this member */ on?: boolean;
  /** the drop target this card is for a dragged item (a region id's tail: `drop:<this>`) */
  drop?: string;
  /** a word on the card now ('acting') */
  note?: string;
  /** one line about the member for the pointer */
  tip?: string;
  /** further values the title's own sheet shows (purse, age, ...), in its order */
  facts?: { label: string; value: string }[];
  extras?: Record<string, unknown>;
}
export interface HandView {
  slot: string; busy: boolean;
  item?: ItemView | null;
  /** drawn while the hand is empty */
  empty?: ArtRef;
  /** `take` = one press puts the item in hand (a drag may start); `drop` = the press for taking and putting; `use` = strike or shoot with this hand (the same action on both hands: the title has one attack press for
   *  the character and picks the hand itself); `power` = the press for the magic in the thing held, where the title has a separate one */
  on?: { take?: string; drop?: string; use?: string; power?: string };
  /** the number the title shows on the hand after a hit */
  hit?: number;
}
export interface PartyView { members: CharView[]; selected: number | null; shared?: Gauge[] }

export interface ItemView {
  /** a handle valid in this snapshot only ('obj:37', 'm2:1:pack:3') */
  ref: string;
  /** title-native item id or class */
  kind: number;
  /** null when the game shows no name here (Black Crypt shows icons, and the name of the item in hand) */
  name: string | null;
  /** remake word for what the picture shows ('food', 'container', ...); a screen's fallback for a missing name */
  category?: string;
  icon?: ArtRef;
  charges?: number; count?: number; weight?: number; cursed?: boolean;
  /** CharView ids; present only when the original shows it, or assist is on */
  usableBy?: number[];
  /** the picture for a title without item art (an icon of the kit), and whether it is drawn as not for the member shown (assist) */
  glyph?: string; unfit?: boolean;
  tip?: string;
  extras?: Record<string, unknown>;
}
export interface SlotView {
  /** title-native ('p1.s5', 'box2', 'c7', 'eq.3') */
  id: string;
  /** open hint for layout only: 'head', 'body', 'hand.left', 'hand.right', 'legs', 'feet', 'bag', 'chest', 'cell', 'mouth', 'book', ...; unknown = a list row */
  role?: string;
  label?: string;
  item: ItemView | null;
  /** drawn while the slot is empty (the title's own silhouette) */
  empty?: ArtRef;
  /** why the slot takes no press now, when known (remake wording) */
  blocked?: string;
  /** a container slot whose contents are shown now */
  open?: boolean;
  /** the key the title has for the slot, and whether it asks for one of these slots now */
  mark?: string; asked?: boolean; /** the title's own cursor is on it */ cursor?: boolean;
  /** the payload of a drag starting here, for a title whose drags are key sequences of its own (it resolves payload and target itself) */
  drag?: string;
  /** action ids; `take` = one press of it puts the slot's item in hand, so a drag may start here (absent: no drag); `drop` = the press that puts the held item here */
  on: { primary?: string; secondary?: string; take?: string; drop?: string };
}
export interface ContainerView {
  id: string; owner: number | 'party' | 'held' | 'floor';
  label?: string;
  layout: { kind: 'doll' | 'grid' | 'list'; cols?: number; page?: number; pages?: number };
  /** the action that turns the page, with its remake label */
  flip?: string;
  /** the drop target the whole container is (`drop:<this>`; see `SlotView.drag`) */
  drop?: string;
  slots: SlotView[];
}
export interface ItemsView {
  containers: ContainerView[];
  held: ItemView | null;
  /** the action that leaves the inventory (the game's own "back") */
  close?: string;
}

/** 'torch' = a wall with a light on it; an adapter gives it only when the game's own map draws it differently from a wall, or with assist on */
export type EdgeKind = 'open' | 'wall' | 'door' | 'torch' | 'unknown';
export interface MapCell {
  x: number; y: number;
  kind: 'floor' | 'wall' | 'door' | 'stairs' | 'feature' | 'dark' | 'unknown';
  /** title-native tile index and the title's own tile art */
  tile?: number; art?: ArtRef;
  /** N E S W, only when geometry === 'edges' */
  edges?: [EdgeKind, EdgeKind, EdgeKind, EdgeKind];
  tip?: string;
}
export interface MapKnowledge {
  /** where the cells come from */
  source: 'game' | 'assist-walked';
  /** what the original records */
  persist: 'stored' | 'transient' | 'none';
  /** the title's own rule, in remake wording */
  rule: { id: string; text: string };
  /** the rule is met now: squares are being recorded */
  recording: boolean;
  /** the game's own map may be opened now */
  viewable: boolean;
  /** action id of the title's own "open map"; absent = it cannot be opened now */
  open?: string;
  /** shown when there is nothing to draw */
  empty?: string;
}
export interface MapView {
  area: { id: string; label: string | null; w: number; h: number };
  geometry: 'cells' | 'edges';
  /** y grows north */
  yUp: boolean;
  /** the squares the player may see now: known squares only, and none while the game would not show its map (unless assist is on) */
  cells: MapCell[];
  party: { x: number; y: number; facing: 0 | 1 | 2 | 3 } | null;
  knowledge: MapKnowledge;
  /** the game's own map screen is up: the action that closes it */
  close?: string;
}

/** The title's own 3D picture as the shared screens embed it: a rectangle of the original frame, with the places the game would take a press in, front-most first. */
export interface PictureView { src: string; x: number; y: number; w: number; h: number; zones: { x: number; y: number; w: number; h: number; action: string; tip?: string }[] }

/** What the exploring screen needs beside the party, the picture and the map; null while the title is on another screen. */
export interface FrameView {
  /** member ids by row, the front row first, left to right as the party faces */
  rows: number[][];
  /** the movement pad; `pressed` = the arrow the title shows as pressed. Absent while the title has something else in its place (`choices`) */
  pad?: { /** the title has no steps to the side: those two places stay empty */ noStrafe?: boolean; on: { forward?: string; back?: string; left?: string; right?: string; turnLeft?: string; turnRight?: string }; pressed?: 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight' };
  choices?: FrameButton[];
  /** the button that leads to resting, saving and the like */
  menu?: FrameButton;
  /** a list in the place of the pad and the compass (the groups the party fights, things found): a press on a row with either button is `action`; `drag` = its payload for a drag onto a
   *  card with `drop`. `picture` = a crop of the title's own screen instead of rows */
  panel?: { label: string; note?: string; rows: { label: string; note?: string; action?: string; asked?: boolean; drag?: string; icon?: ArtRef; on?: boolean; tip?: string }[]; picture?: { src: string; x: number; y: number; w: number; h: number } };
  /** the direction shown on the compass; null = the title has one and it shows nothing now; absent = none */
  facing?: 0 | 1 | 2 | 3 | null;
  /** a short list at hand while exploring (memorised spells): whose, the lines, and the way to the full screen */
  list?: { tabs: { label: string; on: boolean; action?: string; tip?: string }[]; rows: { label: string | null; action?: string; tip?: string }[]; open?: FrameButton };
  /** a text the title puts up while exploring, as a part of its own picture, and the press that takes it away */
  notice?: { src: string; x: number; y: number; w: number; h: number; close?: string; /** a low, broad text: drawn over the place of the pad instead of under the cards */ wide?: boolean;
    /** a line is being typed into a broad text: a keyboard under it, 20 keys a row (an icon stands for the label) */ keys?: FrameButton[] };
  /** a band of the title's own picture that belongs above the view (spells at work, ...) */
  strip?: { src: string; x: number; y: number; w: number; h: number };
  /** the title's one-line message under the view, cut from its picture; null = the title has the line and nothing stands on it now; and what to say there meanwhile */
  line?: { src: string; x: number; y: number; w: number; h: number } | null; caption?: string;
  /** the title asks something while the view stays up: the question and its answers stand in the place of the commands (members answer on their cards) */
  ask?: { text: string; buttons: FrameButton[] };
  /** the press on nothing with the right button */
  inventory?: string;
  /** the title's commands while exploring, as buttons (without `action`: greyed) */
  commands?: FrameButton[];
  /** lines under the view: where the party is as the title says it, and the title's own message (`strong`) */
  status?: { text: string; strong?: boolean }[];
  /** the title's running messages, the newest last */
  log?: string[];
}
export interface FrameButton { label: string; action?: string; tip?: string; /** an icon of the kit */ icon?: string; /** the title's key for it */ hint?: string; /** the title's own cursor is on it */ on?: boolean }

/** the character screen of a title that asks for things by key (`screens/sheet.ts`): the member is `party.selected`, what is worn and carried are lists */
export interface SheetView {
  worn: ContainerView; carried: ContainerView;
  /** a place to drop an item on, beside the lists */
  well?: { label: string; drop: string };
  /** the title's commands on this screen; replaced by `ask` while it asks something */
  commands: FrameButton[];
  ask?: { text: string; note?: string; buttons: FrameButton[]; /** a number being typed: what is typed so far; the buttons are then a pad, digits first */ entry?: { text: string; note?: string } };
  /** the spell book, in the place of the lists while a spell is asked for */
  book?: { rows: { label: string; on: boolean; spells: { label: string; known: boolean; action?: string; tip?: string; note?: string }[] }[]; empty?: string; note?: string };
  /** a list to choose from (or only to read), in the place of the two lists: spells by realm, skills by page, the things to use; the tabs change what is listed */
  choose?: { label: string; tabs?: { label: string; note?: string; action?: string; on?: boolean }[]; rows: { label: string; note?: string; icon?: ArtRef; action?: string; on?: boolean; tip?: string; /** the number of the row can be changed: the presses for one less and one more */ step?: { less?: string; more?: string } }[]; empty?: string; foot?: string };
  /** a text or a small window the title puts up over the lists, cut from its picture, and the press that takes it away */
  text?: { src: string; x: number; y: number; w: number; h: number; close?: string };
  /** the title's own prompt lines, cut from its picture */
  strip?: { src: string; x: number; y: number; w: number; h: number };
  /** or the same lines as text, read off its screen */
  lines?: string[];
  close?: string; /** the title's own cursor is on the way back */ closeOn?: boolean;
}

export interface UiAction {
  /** stable id ('move.forward', 'bc.r2.1e.left') */
  id: string;
  /** the exact engine command (the MM titles); null = UI only, or the title-native `input` says it */
  cmd: unknown | null;
  /** title-native input (Black Crypt: a region and a button); opaque to the kit */
  input?: unknown;
  /** the title's own keys (DOM `KeyboardEvent.code`); [] when the original has none */
  keys: string[];
  label: string; icon?: string;
  member?: number;
  target?: { kind: 'monster' | 'member' | 'item' | 'slot'; index: number };
  /** guarded steps: each fires only while its guard holds */
  plan?: { id: string; when: string }[];
  repeat?: boolean;
  /** shown greyed with this reason; `perform` refuses it */
  disabled?: string;
}

/** a state the shared screens must yield to (a question, a dialog, another screen of the title) */
export interface WaitView { kind: 'modal' | 'choice' | 'member' | 'text' | 'key'; id: string; text?: string[]; answers?: string[] }

export interface GameView<X = unknown> {
  v: typeof GAME_VIEW_VERSION;
  /** engine id */
  title: string;
  tick: number;
  clock: 'realtime' | 'turn';
  party: PartyView;
  items: ItemsView | null;
  map: MapView | null;
  /** the walked map (`assist-map.ts`), a map of its own beside the game's and never mixed with it; there only with assist on */
  walked?: MapView;
  picture?: PictureView | null;
  /** the exploring screen, null while another one is up */
  frame?: FrameView | null;
  /** the character screen of a title that asks by key, null while another one is up */
  sheet?: SheetView | null;
  actions: UiAction[];
  wait: WaitView | null;
  extras: X;
}

/** What a title implements. Sections are computed on demand: a view is drawn every animation frame. */
export interface GameViewSource<X = unknown> {
  readonly version: typeof GAME_VIEW_VERSION;
  party(): PartyView;
  items(): ItemsView | null;
  map(): MapView | null;
  /** the walked map, null with assist off */
  walked?(): MapView | null;
  picture?(): PictureView | null;
  frame?(): FrameView | null;
  sheet?(): SheetView | null;
  actions(): UiAction[];
  wait(): WaitView | null;
  extras(): X;
  /** all sections; tests and the debug hook */
  snapshot(): GameView<X>;
  /** THE one dispatch path; false = not legal now, nothing was sent */
  perform(id: string): boolean;
  /** true while the title drops input (an animation the game is inside of): a guarded plan waits instead of ending */
  busy?(): boolean;
}
