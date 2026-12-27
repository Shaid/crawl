/**
 * What the play audit found, through the shell engine on the user's files (skipped without them): finds reach the
 * packs, a risky rest is asked about, a new character can be trained with the player's keys, and the bot runs clean.
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImageMem } from '../image-mem';
import { keyCommand, loadEngine, play } from '../remake/longplay';
import type { Mm3State } from '../remake/engine';
import { takeFinds } from '../remake/squares';
import { trainEligibility } from '../rules4';
import { g } from '../rules-mem';
import { EXE } from './retail';

const present = existsSync(EXE) && existsSync('public/assets/mm3/amiga/engine/world.json');
const CHARS = -0xc78, SIZE = 0x130;

describe.skipIf(!present)('mm3 play audit fixes', () => {
  const loaded = present ? loadEngine() : null;
  const fresh = () => loaded!.engine.newGame(loaded!.world, 1);
  const press = (s: Mm3State, code: string) => { const c = keyCommand(loaded!.engine.view(s), code); return c ? loaded!.engine.step(s, [c]) : []; };

  it('puts what a square gave into a pack, and the gold into the purse', () => {
    const s = fresh(), m = s.m, said: string[] = [];
    const gold = m.r32(g(-0x1308));
    const carried = () => Array.from({ length: m.r8(g(-0x1672)) * 18 }, (_, k) => m.r8(g(CHARS) + Math.trunc(k / 18) * SIZE + 0xdc + (k % 18))).filter(x => x).length;
    const before = carried();
    m.w8(g(0x709b), 1); m.w8(g(0x70ae), 3); m.w32(g(0x70a0), 25);
    takeFinds(m, { say: t => said.push(t), itemName: id => `item ${id}` });
    expect(carried()).toBe(before + 1);
    expect(m.r32(g(-0x1308))).toBe(gold + 25);
    expect(said.length).toBe(2);
  });

  it('asks before a rest that may kill, and rests only on yes', () => {
    const s = fresh();
    const { minutes } = loaded!.engine.view(s);
    for (const off of [0x14, 0x15]) s.m.w8(g(CHARS) + off, 0);       // made up: a first attribute of nothing
    press(s, 'KeyR');
    expect(s.ask?.kind).toBe('yesno');
    const no = { ...s, m: Object.assign(new ImageMem(), { bytes: s.m.bytes.slice() }) };
    press(no as Mm3State, 'KeyN');
    expect(loaded!.engine.view(no as Mm3State).minutes).toBe(minutes);
    press(s, 'KeyY');
    // the night's report waits for a key
    expect(s.ask?.kind).toBe('key');
    press(s, 'Space');
    expect(s.ask).toBeNull();
  });

  it('trains a member who has the experience, by keys', () => {
    const s = fresh();
    const need = trainEligibility(s.m, g(CHARS)).ret;
    s.m.w8(g(-0x1665), s.m.r8(g(0xdb8)));
    expect(need).toBeGreaterThan(0);
    s.m.w32(g(CHARS) + 0x12c, need);                       // made-up experience
    // the way to the hall, searched with a player's steps
    const copy = (x: Mm3State): Mm3State => { const m = new ImageMem(); m.bytes.set(x.m.bytes); return { ...x, m, log: [...x.log], told: [...x.told], kept: { ...x.kept } }; };
    const queue = [s], seen = new Set<string>();
    let hall: Mm3State | null = null;
    while (queue.length && !hall) {
      const at = queue.shift()!;
      for (const k of at.ask ? ['KeyY', 'KeyN'] : ['KeyW', 'KeyQ', 'KeyE']) {
        const n = copy(at);
        press(n, k);
        const v = loaded!.engine.view(n);
        if (v.ask?.kind === 'svc' && /training/i.test(v.window.join(' '))) { hall = n; break; }
        if (v.fight || v.screen || v.ask?.kind === 'svc' || v.ask?.kind === 'shop') continue;
        const key = `${v.map},${v.x},${v.y},${v.facing},${n.ask?.label ?? ''}`;
        if (!seen.has(key)) { seen.add(key); queue.push(n); }
      }
    }
    expect(hall).not.toBeNull();
    const level = () => loaded!.engine.view(hall!).party[0]!.level;
    const was = level();
    press(hall!, 'KeyY');
    press(hall!, 'KeyT');
    // the game's memory changes when the screen is left
    press(hall!, 'Escape');
    expect(level()).toBe(was + 1);
  });

  it('a short bot run has no exception, stuck wait or save drift', () => {
    expect(play(3, 4000, loaded!).failures).toEqual([]);
  });
});
