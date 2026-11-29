/**
 * Glue between the engine and the walker view: `createBcLive` builds the `BlackCryptLive` plug (live entity source, monster and effect overlay, hotspot -> command)
 * that both the browser shell and the headless renderer attach with `BlackCryptView.setLive`. UI-free; the only inputs are the engine state getter and the loaded banks.
 */
import { resolveFrameName, type PieceBankLookup, type Pose, type DrawItem, type EntityRecord } from '@seer-project/dungeon';
import type { DrawnHotspot } from './ui';
import type { BlackCryptLive } from '../../walker/games';
import { BcEngine, type BcState, type BcCmd } from './engine';
import { CELL } from '../rules-spell9';
import { DIRS } from '../bc-sim';
import { MonsterSprites, EffectTracker, entityFromRaw, monsterItems, effectItems, type BcEventLike, type MonsterGroup, type FrameInfo } from './live-scene';

export interface BcLiveOptions {
  state: () => BcState;
  banks: PieceBankLookup;
  groups: MonsterGroup[];
  getPose: () => Pose;
  /** a click on a door / lever hotspot through the package's own pick (legacy path; the front ends now route clicks through ui.ts and leave this unset) */
  onCommand?: (c: BcCmd) => void;
  /** effect sprite frames (BCSPEED atlas names); defaults are a guess at "hit" and "cast" (hyp) */
  effectFrames?: { hit: string[]; cast: string[] };
}

export interface BcLive extends BlackCryptLive {
  /** feed one tick's engine events (spawns effects); call before `refresh` */
  feed(events: BcEventLike[]): void;
  /** advance the effect timers one tick */
  tick(): void;
  readonly effects: ReturnType<EffectTracker['tick']>;
}

/**
 * The hotspots the view builder drew this frame (`DrawItem.hotspot`, the package's per-piece codes) with each piece's destination rectangle, resolved the way the
 * package's own `pickHotspot` sizes it (srcW/srcH, else the bank frame). Input for `ui.ts` `frameHotspots`, which picks the game's three per-frame slots.
 */
export function drawnHotspots(items: readonly DrawItem[], banks: PieceBankLookup, tick: number): DrawnHotspot[] {
  const out: DrawnHotspot[] = [];
  for (const it of items) {
    if (!it.hotspot) continue;
    const bank = banks[it.bank]; if (!bank) continue;
    let name: string;
    try { name = resolveFrameName(it.frame, tick, it.cellX !== undefined && it.cellY !== undefined ? { x: it.cellX, y: it.cellY } : undefined); } catch { continue; }
    if (!bank.hasFrame(name)) continue;
    const f = bank.frame(name);
    out.push({ code: it.hotspot.code, depth: it.depth, lateral: it.lateral, x: it.destX, y: it.destY, w: it.srcW ?? f.w, h: it.srcH ?? f.h });
  }
  return out;
}

/**
 * The pulled door chain. The game draws a door switch (structure type 0x0F) from its own record word +2 (S_1 `+0x2ACC`..`+0x2B2A`): 0 = the hanging chain at
 * depths 1-3 (`+0x25F9E`, descriptors `+0x26000` records 0-2), 1 = the long pulled chain `pull-chain-0` (16x38, `+0x26100`, record 3) drawn ONLY for the
 * switch directly in front (depth 1, lateral 0), at the same top-left as the hanging one on the reachable side ((158, 50), `+0x26136`). The party door click
 * `+0x1110A` (harness, `rules-action.ts doorClick`) sets +2 = 1, redraws the viewport (`+0x2D46`) and flips buffers, changes the door, redraws again, and
 * clears +2 at the end WITHOUT a further redraw (code). So after an open or a close the screen keeps the pulled chain beside the moved door until the next
 * viewport redraw. Which events redraw the viewport is not traced: the remake keeps the pulled chain until the party's pose changes (hyp).
 */
export interface PulledChain { map: number; x: number; y: number; px: number; py: number; facing: number }

/** the latch after one tick's events: set by a door that opened or closed (door click, or a key that opened its lock), cleared when the pose changes */
export function pulledAfter(prev: PulledChain | null, events: readonly BcEventLike[], pose: { map: number; x: number; y: number; facing: number }, doorMoved: (e: BcEventLike) => boolean): PulledChain | null {
  let cur = prev && prev.map === pose.map && prev.px === pose.x && prev.py === pose.y && prev.facing === pose.facing ? prev : null;
  for (const e of events) {
    if (!doorMoved(e)) continue;
    const [dx, dy] = DIRS[pose.facing & 3];
    cur = { map: pose.map, x: pose.x + dx, y: pose.y + dy, px: pose.x, py: pose.y, facing: pose.facing };
  }
  return cur;
}

/** the static view list with the pulled chain in place of the hanging one (same piece, same destination, frame `pull-chain-0`) */
export function withPulledChain(base: DrawItem[], latch: PulledChain | null, pose: { map: number; x: number; y: number; facing: number }): DrawItem[] {
  if (!latch || latch.map !== pose.map || latch.px !== pose.x || latch.py !== pose.y || latch.facing !== pose.facing) return base;
  let hit = false;
  const out = base.map(it => {
    if (it.propType !== 'door-switch' || it.depth !== 1 || it.lateral !== 0 || it.cellX !== latch.x || it.cellY !== latch.y) return it;
    hit = true;
    const { srcX: _x, srcY: _y, srcW: _w, srcH: _h, ...rest } = it;
    return { ...rest, frame: 'pull-chain-0', origin: 'bcdft S_1+0x26100 (pulled door chain, descriptor record 3 at +0x26054; position +0x26136)' };
  });
  return hit ? out : base;
}

export function createBcLive(o: BcLiveOptions): BcLive {
  const frameOf = (b: string) => (name: string): FrameInfo | undefined => { try { const r = o.banks[b].frame(name); return { name, x: r.x, y: r.y, w: r.w, h: r.h }; } catch { return undefined; } };
  const sprites = new MonsterSprites(o.groups, frameOf('monsters'));
  const fx = new EffectTracker(o.effectFrames ?? { hit: ['gfk03_f1'], cast: ['gfk02_f2'] });
  const wallAt = (st: BcState, x: number, y: number, d: number) => x >= 0 && y >= 0 && x < 64 && y < 64 && ((((st.sim.a.w(CELL(x, y)) << 16) | st.sim.a.w(CELL(x, y) + 2)) >>> 0) & (0x1000 << d)) !== 0;
  let pulled: PulledChain | null = null;
  const poseNow = () => { const st = o.state(), p = BcEngine.view(st).pose; return { map: st.map, x: p.x, y: p.y, facing: p.facing }; };
  const doorMoved = (e: BcEventLike) => e.what === 'door open' || e.what === 'door close' || (e.what === 'use-key' && e.used === true && frontDoorOpen());
  const frontDoorOpen = () => {
    const st = o.state(), p = poseNow(), [dx, dy] = DIRS[p.facing & 3];
    return BcEngine.entitiesAt(st, p.x + dx, p.y + dy).some(e => e.raw[5] === 0x11 && ((e.raw[0xe] << 8) | e.raw[0xf]) === 1);
  };
  const live: BcLive = {
    rewrite(base) { return withPulledChain(base, pulled, poseNow()); },
    source: {
      entities(x, y) {
        const st = o.state();
        return BcEngine.entitiesAt(st, x, y).map(e => ({ handle: `live:${st.map}:${y}:${x}:${e.id}`, entity: entityFromRaw(e) }));
      },
    },
    overlay(pose: Pose, _base: DrawItem[]): DrawItem[] {
      const st = o.state(), v = BcEngine.view(st);
      const side = (depth: number, s: -1 | 1) => {
        const c = v.scene.find(k => k.depth === depth && k.lateral === 0);
        return !!c && wallAt(st, c.x, c.y, (pose.facing + (s === 1 ? 1 : 3)) & 3);
      };
      const mons = monsterItems(v.scene, st.map, sprites, 'monsters', side);
      return [...mons, ...effectItems(fx.effects, 'bcspeed', n => { const f = frameOf('bcspeed')(n); return f; })];
    },
    onHotspot(_h: { code: number }, entity: EntityRecord | null, _handle: string | null) {
      // the package's door-lock / door-switch hotspots: a door frame in front is opened by the engine's own command
      if (entity && entity.type === 0x11) o.onCommand?.({ kind: 'openDoor' });
    },
    feed(events) {
      pulled = pulledAfter(pulled, events, poseNow(), doorMoved);
      const st = o.state(), v = BcEngine.view(st);
      fx.feed(events, id => { const c = v.scene.find(k => k.monsters.some(m => m.id === id)); return c ? { depth: c.depth, lateral: c.lateral } : null; });
    },
    tick() { fx.tick(); },
    get effects() { return fx.effects; },
  };
  return live;
}
