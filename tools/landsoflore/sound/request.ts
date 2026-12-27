/**
 * The program's rules for what is heard: how loud an effect from a block is (`067a:02f5`), sample or FM and with what
 * priority and volume (`067a:0417`), which of the four digital voices takes a sample (`16cf:01c8`, `16cf:0ae2`), which
 * recorded line a string and a speaker stand for (`154c:040d`, `154c:057b`) and who speaks a character's line
 * (`130a:03cd`). Compared with the program on made-up state (`rules_oracle/soundreq.py`). Browser safe.
 */
import { apart } from '../monster-turn.ts';
import { direction } from '../monsters.ts';
import type { LolRules } from '../rules.ts';

const s16 = (v: number) => (v << 16) >> 16;

/** the step table of the eight directions, DS:1e9a */
const STEPS = 0x1e9a;
/** `0845:0cf7` as `067a:02f5` asks it: a marked block, or the wall on side 2 has flag bit 1 */
const WALL_SIDE = 0, WALL_MASK = 1;

/**
 * The loudness (0 to 240) of an effect at `block` for a party at `party`, or null when it is too far to be heard.
 * Each of up to three blocks on the way that has a wall halves it. `far` reads the program's code bytes (the
 * direction table of `1afa:0010`). `reach` is 15, or 3 for the program's sound devices 6 and 7.
 * Block 0 means "here": the program then takes a distance it has not set (240 here, hyp).
 */
export function loudness(g: LolRules, far: (seg: number, ofs: number) => number, party: number, block: number, reach = 15): number | null {
  const distance = block ? apart(party, block) : 0;
  if (distance > reach) return null;
  let volume = (15 - distance) << 4, at = party;
  for (let n = 3; n > 0 && at !== block && block !== party; n--) {
    const dir = direction(far, at & 0x1f, s16(at) >> 5, block & 0x1f, s16(block) >> 5);
    at = (at + g.u16(STEPS + 2 * dir)) & 0xffff;
    if (at !== block && g.testWall(at, WALL_SIDE, WALL_MASK)) volume >>= 1;
  }
  return volume;
}

export interface Request {
  /** a digital sample: its priority and its volume (0 to 255) */
  sample: { priority: number; volume: number } | null;
  /** otherwise the AdLib driver: the sound number and the volume it is attenuated with */
  fm: { id: number; volume: number } | null;
}

/**
 * `067a:0417` for an AdLib card. `priority` is the effect's word in the program's table (above 0 it scales with the
 * loudness; 0 or below stands as is and the FM sound plays at full volume), `volume` the loudness asked for,
 * `free` whether the digital voices take that priority, `loaded` whether a sample is there, `setting` the sample
 * volume of the options (a signed byte).
 */
export function request(id: number, volume: number, priority: number, setting: number, free: (priority: number) => boolean, loaded: boolean): Request {
  const p = priority > 0 ? s16(priority * volume) >> 8 : -priority;
  if (free(p) && loaded) {
    const full = Math.trunc(setting * 200 / 100) + 0x37;
    return { sample: { priority: p, volume: volume === 0xff ? full & 0xffff : ((full * volume) & 0xffff) >>> 8 }, fm: null };
  }
  return { sample: null, fm: { id: id === 0xa8 ? 0xa7 : id, volume: priority < 0 ? 0xff : volume } };
}

/** the four digital voices: the priority of each one that is busy, null when free */
export type Voices = (number | null)[];
/** `16cf:0ae2`: the voice that takes a sample of this priority, or -1 (`16cf:01c8` answers whether there is one) */
export function voiceFor(voices: Voices, priority: number): number {
  const idle = voices.findIndex(v => v === null);
  return idle >= 0 ? idle : voices.findIndex(v => v !== null && v <= priority);
}

/** one file of a `.TLK` archive as the program indexes it: the string, the speaker's letter, the part */
export interface SpeechEntry { id: number; ch: number; part: number }

/** the index entry of a file name (`154c:02ec`, read, not run); `common` is the archive 00, whose strings have 0x4000 */
export function speechEntry(name: string, common: boolean): SpeechEntry | null {
  const n = name.toUpperCase();
  const make = (id: number, ch: string | undefined, part: string | undefined): SpeechEntry | null =>
    Number.isNaN(id) || !ch || !part ? null : { id: id & 0xffff, ch: ch.charCodeAt(0), part: (part.charCodeAt(0) - 0x30) & 0xff };
  if (common) { const m = /^([0-9A-F]{1,3})(.)(.)/.exec(n); return m ? make(parseInt(m[1]!, 16) | 0x4000, m[2], m[3]) : null; }
  if (n.startsWith('@')) { const m = /^@(\d{1,4})(.)/.exec(n); return m ? make(Number(m[1]) + 1000, m[2], '0') : null; }
  const m = /^(\d{1,3})(.)(.)/.exec(n);
  return m ? make(Number(m[1]), m[2], m[3]) : null;
}

const ANY = 0x5f;       // '_'
const END = 0x30;       // '0' as a speaker: the search gives up
const s8 = (v: number) => (v << 24) >> 24;

/**
 * The entries of a spoken line (indexes into `list`, in order), or none. `list` is the archive's index without its
 * first and last files (`00000.VOC` and the empty name). The program's own quirk is kept: when the speaker has no
 * recording of the string, the walk runs into the neighbouring string and takes what it finds there. A walk that
 * leaves the list ends in the program at the archive's first or last file; here that is none.
 */
export function findLine(list: readonly SpeechEntry[], id: number, speaker: number): number[] {
  // the C library's binary search (`242d:000f`), by string alone, the difference as a signed word
  let at = -1;
  for (let lo = 0, hi = list.length - 1; list.length;) {
    const mid = (lo + hi) >> 1, e = list[mid];
    if (!e) break;
    const d = s16(id - e.id);
    if (!d) { at = mid; break; }
    if (lo > hi) break;
    if (d < 0) hi = mid - 1; else lo = mid + 1;
  }
  if (at < 0) {
    // that last comparison can fall on the dummy before the list, whose string is 0: the walk then steps into the
    // first string and takes it
    if (id || !list.length || speaker === 0 || list[0]!.id === 0) return [];
    at = 0;
  } else if (list[at]!.ch !== ANY) {
    const step = s8(list[at]!.ch) > s16(speaker) ? -1 : 1;
    while (s8(list[at]!.ch) !== s16(speaker) && list[at]!.id === id) {
      at += step;
      const e = list[at];
      if (!e || e.ch === END) return [];
    }
  }
  while (list[at]!.part !== 0 && at > 0) at--;
  const first = list[at]!, parts = [at];
  for (let i = at + 1; list[i] && list[i]!.id === first.id && list[i]!.ch === first.ch; i++) parts.push(i);
  return parts;
}

/** what is read of a member's record (0x82 bytes): flags at +0, the name from +2, the character's number at +0x0e */
export interface MemberSeen { active: boolean; initial: number; who: number }

/**
 * `130a:03cd`: who says a character's line given the script's speaker number: the number the voice is looked up with,
 * or null when that character is not in the party, and then the program neither prints nor speaks the line.
 * 0 is the first member, 1 the current one, others are characters' numbers; -1 (a member by chance) is taken as the
 * first (hyp: the program draws from its generator).
 */
export function speakerOf(speaker: number, current: number, members: readonly MemberSeen[]): number | null {
  let s = s16(speaker), d: number;
  if (s !== -1 && s & 0x70) { s = s16(s ^ 0x70); d = 0; }
  else if (s === 1) { s = current ? members[current]?.who ?? 0 : 0; d = s; }
  else d = s;
  if (s < 0) return 0;
  if (s > 0) {
    const j = members.findIndex(m => m.who === s && m.active);
    if (j >= 0) return d === s ? j : d;
    if (s !== 8) return null;
  }
  return d;
}

/** `154c:057b`: the letter a recording is looked up with: a letter as it is, else the member's name's first */
export function letterOf(who: number, members: readonly MemberSeen[]): number {
  if (who >= 0x41) return who & 0xff;
  const m = members[who];
  return m?.active ? m.initial : 0;
}
