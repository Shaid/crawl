/**
 * Dungeon Master: Theron's Quest (PC Engine CD) on the remake shell. Movement,
 * doors, switches and plates are `../pcecd/play.ts`; the picture and the place
 * a click must hit are `../pcecd/view.ts`. No code of the program runs here.
 *
 * Exploring with objects: the one hand takes and puts things on the floor and in
 * alcoves, and walls, keyholes and plates react. No champions but Theron and no
 * carried packs, nothing is thrown, creature groups stand still and block the
 * way. The dungeon is chosen on the first screen.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine.ts';
import { objectTypes } from '../pcecd/objects.ts';
import { COMMANDS, Play, type Place, type PlayState } from '../pcecd/play.ts';
import type { Box } from '../pcecd/blit.ts';
import { ViewRenderer, type ViewResult } from '../pcecd/view.ts';
import { dropZones, DUNGEONS, type World } from './world.ts';
import { layout, PICK, VIEW_AT, within, type Command } from './layout.ts';

export type Cmd =
  | { kind: 'move'; command: Command }
  /** A click at 320x200 screen coordinates. */
  | { kind: 'press'; x: number; y: number }
  | { kind: 'choose'; dungeon: number }
  /** The door button or wall switch straight ahead, for a keyboard. */
  | { kind: 'reach' }
  /** Take from a place with an empty hand, or put there what is held. */
  | { kind: 'place'; place: Place };

export type Ev =
  | { type: 'dungeon'; dungeon: number }
  | { type: 'moved' }
  | { type: 'blocked' }
  | { type: 'map'; map: number };

export interface State {
  world: World;
  /** null until a dungeon is chosen. */
  play: Play | null;
  dungeon: number;
  /** Commands waiting: the game takes one a pass. */
  queue: Cmd[];
  /** Counts passes that changed something, for the picture. */
  changes: number;
  renderer: ViewRenderer | null;
  drawn: { key: string; result: ViewResult } | null;
}

export type View =
  | { mode: 'choose' }
  | {
      mode: 'dungeon';
      dungeon: number;
      map: number;
      x: number;
      y: number;
      direction: number;
      /** 224x136 colour numbers. */
      pixels: Uint8Array;
      colours: number[][];
      /** The thing type in the hand, if any. */
      held: number | null;
      /** Writing straight ahead is not drawn. */
      hiddenWriting: boolean;
      key: string;
    };

export const PASS_MS = 166;

function begin(s: State, dungeon: number, play: Play): void {
  s.dungeon = dungeon;
  s.play = play;
  s.renderer = new ViewRenderer(s.world.dungeons[dungeon]!.block, { maps: play.maps });
  s.drawn = null;
  s.queue = [];
}

export function choose(s: State, dungeon: number): void {
  const d = s.world.dungeons[dungeon]!;
  const play = new Play(d.maps, d.start, objectTypes(d.block));
  play.arrive();
  play.tick();
  begin(s, dungeon, play);
}

function picture(s: State): ViewResult {
  const play = s.play!;
  const p = play.pose;
  // The teleporter field moves on with every drawing, so it is drawn once a pass.
  const key = `${p.map},${p.x},${p.y},${p.direction},${s.changes},${s.drawn?.result.fields ? play.time : 0}`;
  if (s.drawn?.key !== key) s.drawn = { key, result: s.renderer!.render(p) };
  return s.drawn.result;
}

/** The program's own test of a click: both of a pair of columns and of rows inside. */
const inside = ([x0, x1, y0, y1]: Box, at: { x: number; y: number }): boolean =>
  at.x >= x0 && at.x + 1 < x1 && at.y >= y0 && at.y + 1 < y1;

function ahead(play: Play): number | undefined {
  const { map, x, y, direction } = play.pose;
  const square = play.maps[map]!.columns[x + [0, 1, 0, -1][direction]!]?.[y + [-1, 0, 1, 0][direction]!];
  return square === undefined ? undefined : square >> 5;
}

/**
 * A click in the window, or without a point the keyboard's "what is straight
 * ahead", in the order the program's click handler tries things.
 */
function reach(s: State, at?: { x: number; y: number }): void {
  const play = s.play!;
  const { zone, alcove, things } = picture(s);
  const square = ahead(play);
  const hit = (box: Box | undefined): boolean => !!box && (!at || inside(box, at));
  s.changes++;
  if (play.hand) {
    // With a wall ahead only the party's own square takes things.
    if (at) {
      const place = dropZones(s.world.dungeons[s.dungeon]!.block).findIndex((box, i) => (i < 2 || square !== 0) && inside(box, at));
      if (place >= 0) return play.putDown(place as Place);
      // With anything but a wall ahead the program throws instead; not ported.
      if (square !== 0) return;
    }
    if (square !== 0 || !hit(zone)) return;
    if (alcove) play.putDown('alcove');
    else play.clickWall();
    return;
  }
  if (square === 4) {
    if (hit(zone)) play.pressDoorButton();
  }
  if (at) {
    const place = things.findIndex((t) => hit(t?.box));
    if (place >= 0) return play.pickUp(place === 4 ? 'alcove' : (place as Place));
  }
  if (square === 0 && !alcove && hit(zone)) play.clickWall();
}

function act(s: State, cmd: Cmd, events: Ev[]): void {
  if (!s.play) {
    let d = cmd.kind === 'choose' ? cmd.dungeon : -1;
    if (cmd.kind === 'press') d = PICK.findIndex((r) => within(r, cmd.x, cmd.y));
    if (d < 0 || d >= s.world.dungeons.length) return;
    choose(s, d);
    events.push({ type: 'dungeon', dungeon: d });
    return;
  }
  if (cmd.kind === 'reach') return reach(s);
  if (cmd.kind === 'place') {
    if (s.play.hand) s.play.putDown(cmd.place);
    else s.play.pickUp(cmd.place);
    s.changes++;
    return;
  }
  let command: number | undefined;
  if (cmd.kind === 'move') command = COMMANDS[cmd.command];
  else if (cmd.kind === 'press') {
    const button = layout().find((b) => within(b.rect, cmd.x, cmd.y));
    if (button) command = COMMANDS[button.command];
    else if (within(VIEW_AT, cmd.x, cmd.y)) return reach(s, { x: cmd.x - VIEW_AT.x, y: cmd.y - VIEW_AT.y });
  }
  if (command === undefined) return;
  const play = s.play;
  const was = { ...play.pose };
  play.command(command);
  s.changes++;
  const now = play.pose;
  if (now.map === was.map && now.x === was.x && now.y === was.y && now.direction === was.direction) {
    if (command >= COMMANDS.forward) events.push({ type: 'blocked' });
  } else {
    events.push({ type: 'moved' });
    if (now.map !== was.map) events.push({ type: 'map', map: now.map });
  }
}

interface Saved {
  version: 2;
  dungeon: number;
  play: PlayState | null;
  queue: Cmd[];
}

export function makeTheronEngine(world: World | null): Engine<World, State, Cmd, Ev, View> {
  return {
    id: 'theronsquest',
    timing: { tickMs: PASS_MS },
    detect: (files: FileSet) =>
      files.has('tq.cue') && files.has('tq.bin')
        ? { engine: 'theronsquest', variant: 'pcecd-usa', title: "Dungeon Master: Theron's Quest (PC Engine CD)", evidence: [`tq.bin ${files.size('tq.bin')}`] }
        : null,
    load() {
      if (!world) throw new Error("no dungeons: run `npm run theronsquest:data` to write public/assets/theronsquest/pcecd/remake/");
      return world;
    },
    newGame: (w) => ({ world: w, play: null, dungeon: 0, queue: [], changes: 0, renderer: null, drawn: null }),
    step(s, cmds) {
      const events: Ev[] = [];
      s.queue.push(...cmds);
      const cmd = s.queue.shift();
      if (cmd) act(s, cmd, events);
      if (s.play) {
        const busy = s.play.events.length;
        const was = s.play.pose;
        s.play.tick();
        if (busy) s.changes++;
        if (s.play.pose.map !== was.map) events.push({ type: 'map', map: s.play.pose.map });
      }
      return events;
    },
    view(s) {
      if (!s.play) return { mode: 'choose' };
      const result = picture(s);
      const { map, x, y, direction } = s.play.pose;
      return {
        mode: 'dungeon',
        dungeon: s.dungeon,
        map,
        x,
        y,
        direction,
        pixels: result.pixels,
        colours: s.world.dungeons[s.dungeon]!.colours,
        held: s.play.hand?.type ?? null,
        hiddenWriting: result.missing.has('wall text'),
        key: s.drawn!.key,
      };
    },
    save(s) {
      const saved: Saved = { version: 2, dungeon: s.dungeon, play: s.play?.snapshot() ?? null, queue: s.queue };
      return new TextEncoder().encode(JSON.stringify(saved));
    },
    restore(w, bytes) {
      const saved = JSON.parse(new TextDecoder().decode(bytes)) as Saved;
      if (saved.version !== 2 || !(saved.dungeon >= 0 && saved.dungeon < DUNGEONS)) throw new Error('not a Theron\'s Quest save of this version');
      const s: State = { world: w, play: null, dungeon: 0, queue: [], changes: 0, renderer: null, drawn: null };
      if (saved.play) begin(s, saved.dungeon, Play.restore(saved.play, objectTypes(w.dungeons[saved.dungeon]!.block)));
      s.queue = saved.queue;
      return s;
    },
    coverage: (): CoverageRow[] => [
      { area: 'view', grade: 'harness', note: 'walls, doors, ornaments, things, standing creatures; writing straight ahead not drawn' },
      { area: 'movement, stairs, pits, teleporters', grade: 'harness' },
      { area: 'doors, wall switches, plates', grade: 'harness', note: 'with whatever the hand holds' },
      { area: 'click places', grade: 'harness', note: 'switches, door buttons, lying things' },
      { area: 'objects: hand, floor, alcoves, locks, object plates', grade: 'harness', note: 'no champion packs, no throwing' },
      { area: 'loop rate', grade: 'hyp', note: 'one pass per 166 ms' },
      { area: 'champions and what they carry', grade: 'open' },
      { area: 'creature movement and combat, projectiles', grade: 'open' },
      { area: 'sound', grade: 'open' },
    ],
  };
}
