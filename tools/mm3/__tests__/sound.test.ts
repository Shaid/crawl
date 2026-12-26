/**
 * The ported music and effect player against the program under Unicorn (`rules_oracle/rules20.py`): made-up songs and
 * commands tick by tick, every audio.device request and the whole player memory; then, with the user's files, their
 * own songs by hash and the effect switch.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Player, type Device, type Request } from '../sound/player.ts';
import { soundTables } from '../sound/tables.ts';
import { Mm3Sound, SONG_FILES } from '../sound/director.ts';

type Op = [string, ...(number | string | boolean)[]];
interface Case { periods: string; script: Op[]; out: string[] }
const at = (p: string) => new URL(p, import.meta.url);
const bytes = (b: string) => new Uint8Array(Buffer.from(b, 'base64'));
const vectors = JSON.parse(gunzipSync(readFileSync(at('../rules_oracle/vectors/sound.json.gz'))).toString()) as { cases: Case[]; nulls: { kind: string; a: Case; b: Case }[] };

class Recorder implements Device {
  reqs: Request[] = [];
  busy = 0;
  send(r: Request) { this.reqs.push(r); }
  playing(ch: number) { return !!(this.busy & (1 << ch)); }
}

/** run a script; gives the digest of every step (and where the first difference from `want` is) */
function play(periods: Uint8Array, script: Op[], seen?: Record<string, number>): string[] {
  const dev = new Recorder();
  const p = new Player(periods, dev);
  const digest = (v: number) => {
    const h = createHash('sha1').update(JSON.stringify([v, dev.reqs])).update(p.m.state()).digest('hex').slice(0, 10);
    dev.reqs = [];
    return h;
  };
  const out = [digest(0)];
  for (const op of script) {
    const [k, ...a] = op, n = a.map(Number);
    for (let i = k === 'ticks' ? n[0]! : 1; i > 0; i--) {
      let v = 0;
      if (k === 'load') v = p.load(bytes(a[0] as string)) ? 1 : 0;
      else if (k === 'start') p.start(!!a[0], n[1]!);
      else if (k === 'ticks') p.tick();
      else if (k === 'effect') v = p.effect(n[0]!, n[1]!, n[2]!, n[3]!, n[4]!) ? 1 : 0;
      else if (k === 'raw') v = p.raw(n[0]!, n[1]!, n[2]!, n[3]!, n[4]!);
      else if (k === 'stopraw') p.stopRaw(n[0]!);
      else if (k === 'rawbusy') v = p.rawBusy(n[0]!) ? 1 : 0;
      else if (k === 'skip') v = p.skip(n[0]!) ? 1 : 0;
      else if (k === 'stop') p.stop();
      else if (k === 'resume') p.resume();
      else if (k === 'select') v = p.selectTrack(n[0]!) ? 1 : 0;
      else if (k === 'volume') p.setVolume(n[0]!);
      else if (k === 'busy') dev.busy = n[0]!;
      else if (k === 'beam') p.beamLow = !!n[0];
      else throw new Error(k);
      out.push(digest(v));
    }
  }
  if (seen) for (const [key, c] of Object.entries(p.seen)) seen[key] = (seen[key] ?? 0) + c;
  return out;
}
const firstDifference = (a: string[], b: string[]) => { const i = a.findIndex((x, k) => x !== b[k]); return i < 0 && a.length !== b.length ? Math.min(a.length, b.length) : i; };

describe('mm3 sound player', () => {
  it('equals the program on made-up songs and commands', () => {
    const seen: Record<string, number> = {};
    let steps = 0;
    const different: string[] = [];
    vectors.cases.forEach((c, i) => {
      const got = play(bytes(c.periods), c.script, seen), d = firstDifference(c.out, got);
      steps += c.out.length;
      if (d >= 0) different.push(`case ${i} step ${d} of ${c.out.length}`);
    });
    expect(different).toEqual([]);
    console.log(`sound: ${vectors.cases.length} cases, ${steps} steps`, JSON.stringify(seen));
    // every path the cases are meant to reach
    for (const k of ['a first part', 'a repeating part', 'a channel is taken over', 'no channel', 'a higher octave sample', 'pitch above the table', 'envelope begins', 'envelope next point', 'the envelope ends and holds',
      'release envelope', 'the release ends', 'a released channel is freed', 'pitch glides', 'glide arrives', 'a song note ends', 'an effect note ends', 'tempo set', 'tempo slide', 'loop begins', 'loop goes round', 'loop done',
      'the song ends', 'the song starts again', 'bend', 'instrument', 'velocity 0', 'note off held by the pedal', 'raw sound over', 'raw on both sides', 'beam low: events wait', 'master volume changes',
      'one voice, gliding to the new note', 'a glide from the note before', 'seek wraps', 'seek to a marker', ...[5, 6, 7, 10, 32, 37, 64, 65, 81, 100, 101, 121, 123, 126, 127].map(n => `control ${n}`)])
      expect(seen[k], k).toBeGreaterThan(0);
  });

  it('can tell: with one thing of the input changed both sides move, and each only matches its own input', () => {
    expect(vectors.nulls.map(n => n.kind)).toEqual(['velocity', 'envelope', 'periods', 'volume']);
    for (const n of vectors.nulls) {
      expect(n.a.out, n.kind).not.toEqual(n.b.out);
      expect(play(bytes(n.a.periods), n.a.script), n.kind).toEqual(n.a.out);
      const changed = play(bytes(n.b.periods), n.b.script);
      expect(changed, n.kind).toEqual(n.b.out);
      expect(changed, n.kind).not.toEqual(n.a.out);
    }
  });

  const exe = at('../../../data/mm3/amiga/Might&MagicIII'), retail = at('../rules_oracle/generated/soundretail.json');
  it.skipIf(!existsSync(exe) || !existsSync(retail))('equals the program on the user\'s songs (hashes)', () => {
    const songs = JSON.parse(readFileSync(retail, 'utf8')) as Record<string, { script: Op[]; out: string[] }>;
    // the period table: the program's data at root hunk offset 0x3C76
    const image = readFileSync(exe);
    const code = image.indexOf(Buffer.from([0, 0, 3, 0xe9]));
    const periods = new Uint8Array(image.subarray(code + 8 + 0x3c76, code + 8 + 0x3c76 + 0x202));
    const different: string[] = [];
    let steps = 0;
    const seen: Record<string, number> = {};
    for (const [name, c] of Object.entries(songs)) {
      const file = new Uint8Array(readFileSync(at(`../../../data/mm3/amiga/${name}`)));
      const script: Op[] = [['load', Buffer.from(file).toString('base64')], ...c.script];
      const d = firstDifference(c.out, play(periods, script, seen));
      steps += c.out.length;
      if (d >= 0) different.push(`${name} step ${d} of ${c.out.length}`);
    }
    console.log(`sound, the user's files: ${Object.keys(songs).length}, ${steps} steps`, JSON.stringify(seen));
    expect(different).toEqual([]);
  });
});

describe('mm3 sound tables', () => {
  const exe = at('../../../data/mm3/amiga/Might&MagicIII'), made = at('../rules_oracle/generated/soundeffects.json');
  it.skipIf(!existsSync(exe) || !existsSync(made))('the effect switch, its gate and the maps\' songs equal the program', () => {
    const t = soundTables(new Uint8Array(readFileSync(exe)));
    const want = JSON.parse(readFileSync(made, 'utf8')) as { switch: Record<string, (string | number)[][]>; gate: number[][]; maps: Record<string, string> };
    let different = 0, numbers = 0;
    for (let n = 0; n < 300; n++) {
      // the program's calls: the dice first where a note comes from them (the harness gives the low end)
      const got: (string | number)[][] = [];
      for (const e of t.effect(n)) {
        if (typeof e.note !== 'number') got.push(['dice', e.note.from, e.note.to]);
        got.push(['note', typeof e.note === 'number' ? e.note : e.note.from, e.instrument, e.length, e.velocity, e.side]);
      }
      if (got.length) numbers++;
      if (JSON.stringify(got) !== JSON.stringify(want.switch[String(n)] ?? [])) different++;
      for (const fx of [false, true]) for (const music of [false, true]) {
        const runs = want.gate.some(g => g[0] === n && !!g[1] === fx && !!g[2] === music);
        if ((t.allowed(n, fx, music) && got.length > 0) !== runs) different++;
      }
    }
    expect(different).toBe(0);
    expect(numbers).toBe(Object.keys(want.switch).length);
    for (const [map, song] of Object.entries(want.maps)) expect(t.mapSong(Number(map)), `map ${map}`).toBe(song);
    for (const name of [t.theme, t.effectsFile, ...Object.values(t.services)]) expect(SONG_FILES).toContain(name);
    console.log(`sound tables: ${numbers} effect numbers, ${Object.keys(want.maps).length} maps`);
  });
});

describe('mm3 sound in the remake', () => {
  const exe = at('../../../data/mm3/amiga/Might&MagicIII');
  const files = new Map(SONG_FILES.filter(n => existsSync(at(`../../../data/mm3/amiga/${n}`))).map(n => [n, new Uint8Array(readFileSync(at(`../../../data/mm3/amiga/${n}`)))]));
  const run = (s: Mm3Sound, seconds: number) => {
    const l = new Float32Array(Math.round(seconds * 8000)), r = new Float32Array(l.length);
    s.render(l, r, 8000);
    let peak = 0;
    for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!));
    return peak;
  };
  it.skipIf(!existsSync(exe) || files.size < 2)('plays, changes songs, and is silent without files and without error', () => {
    const set = { exe: new Uint8Array(readFileSync(exe)), files };
    const s = new Mm3Sound(set, { dice: () => 0 });
    s.effect(7);                                     // before anything is loaded
    s.setScene({ map: 1, service: null, dead: false });
    expect(run(s, 4)).toBeGreaterThan(0);
    for (const service of ['bank', 'smithy', 'guild', 'inn', 'tavern', 'temple', 'training'] as const) {
      s.setScene({ map: 1, service, dead: false });
      expect(s.song).toBe(s.tables.services[service]);
      s.effect(20);
      run(s, 2);
      s.setScene({ map: 1, service: null, dead: false });
      run(s, 2);
    }
    s.setScene({ map: 1, service: null, dead: true });
    expect(s.song).toBe(s.tables.theme);
    run(s, 2);
    for (const [music, effects] of [[false, true], [false, false], [true, false], [true, true]] as const) {
      s.setSwitches(music, effects);
      s.effect(7);
      const peak = run(s, 2);
      if (!music && !effects) expect(run(s, 1)).toBe(0);
      else expect(peak).toBeGreaterThan(0);
    }
    expect(s.broken).toBe(null);
    const none = new Mm3Sound({ exe: set.exe, files: new Map() });
    none.setScene({ map: 1, service: null, dead: false });
    none.effect(7);
    expect(run(none, 2)).toBe(0);
    none.setScene({ map: 1, service: 'bank', dead: false });
    none.effect(55);
    expect(run(none, 2)).toBe(0);
    expect(none.broken).toBe(null);
  });
});
