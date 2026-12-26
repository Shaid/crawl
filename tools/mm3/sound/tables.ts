/**
 * What the music and effects need out of the user's executable, read at load: the period table, the five values of
 * each effect number, which song each map and service asks for. The values sit in the program's instructions, so
 * they are picked out of those instructions' operands; no code of the program is run.
 */

/** the CODE hunks of the executable: the root and the overlays by their segment number (1..8) */
export function codeHunks(exe: Uint8Array): { root: Uint8Array; overlays: Uint8Array[] } {
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const u32 = (p: number) => view.getUint32(p);
  const header = (p: number) => {
    while (u32(p)) p += 4 + u32(p) * 4;
    p += 4;
    return p + 12 + 4 * (u32(p + 8) - u32(p + 4) + 1);
  };
  let p = header(4), root: Uint8Array | null = null;
  for (;;) {
    const t = u32(p) & 0x3fffffff;
    if (t === 0x3e9 || t === 0x3ea) { const n = u32(p + 4) * 4; if (t === 0x3e9) root ??= exe.subarray(p + 8, p + 8 + n); p += 8 + n; }
    else if (t === 0x3eb) p += 8;
    else if (t === 0x3ec) { p += 4; while (u32(p)) p += 8 + 4 * u32(p); p += 4; }
    else if (t === 0x3f2) p += 4;
    else break;
  }
  const overlays: Uint8Array[] = [new Uint8Array(0)];
  p += 8 + (u32(p + 4) + 1) * 4;
  while (p < exe.length) {
    const t = u32(p) & 0x3fffffff;
    if (t === 0x3f3) p = header(p + 4);
    else if (t === 0x3e9) { const n = u32(p + 4) * 4; overlays.push(exe.subarray(p + 8, p + 8 + n)); p += 8 + n; }
    else if (t === 0x3f2 || t === 0x3f6) p += 4;
    else break;
  }
  if (!root) throw new Error('no CODE hunk in the MM3 executable');
  return { root, overlays };
}

export interface EffectNote { note: number | { from: number; to: number }; instrument: number; length: number; velocity: number; side: number }
export type ServiceSong = 'bank' | 'smithy' | 'guild' | 'inn' | 'tavern' | 'temple' | 'training' | 'roster';
/** where each service copies its song's name (overlay 5) */
const SERVICE_SITES: Record<Exclude<ServiceSong, 'roster'>, number> = { bank: 0x7ea, smithy: 0x21cc, guild: 0xc9a, inn: 0xef8, tavern: 0x107e, temple: 0x1754, training: 0x1dd8 };

export interface SoundTables {
  periods: Uint8Array;
  /** `R+0x971C`: may this number be played with these two switches */
  allowed(n: number, effects: boolean, music: boolean): boolean;
  /** `R+0x611A`: the notes of a sound number; none for most numbers */
  effect(n: number): EffectNote[];
  /** `R+0x8D58`: the song of a map */
  mapSong(map: number): string;
  services: Record<ServiceSong, string>;
  /** the title's song, also what is named after the party has died */
  theme: string;
  /** what is loaded for the effects alone when music is off */
  effectsFile: string;
}

export function soundTables(exe: Uint8Array): SoundTables {
  const { root, overlays } = codeHunks(exe);
  const reader = (code: Uint8Array) => {
    const w = (p: number) => (code[p]! << 8) | code[p + 1]!;
    const s = (p: number) => (w(p) << 16) >> 16;
    const need = (p: number, op: number) => { if (w(p) !== op) throw new Error(`MM3 sound: not the expected program at ${p.toString(16)}`); };
    /** the name behind `PEA d16(PC)` at `p` */
    const name = (p: number) => {
      need(p, 0x487a);
      let at = p + 2 + s(p + 2), out = '';
      while (code[at]) out += String.fromCharCode(code[at++]!);
      return out.slice(out.indexOf(':') + 1);
    };
    return { w, s, need, name };
  };
  const r = reader(root);

  // the effect switch: one range in front, then a chain of subtractions on the number
  r.need(0x6122, 0x0c44);
  r.need(0x6128, 0x0c44);
  const above = r.s(0x6124), below = r.s(0x612a);
  const arms = new Map<number, number>();
  for (let p = 0x62f2, sum = 0; p < 0x6342; ) {
    const op = r.w(p);
    if ((op & 0xf1ff) === 0x5140) { sum += ((op >> 9) & 7) || 8; p += 2; }
    else if (op === 0x0440) { sum += r.w(p + 2); p += 4; }
    else if (op === 0x6700) { arms.set(sum, p + 2 + r.s(p + 2)); p += 4; }
    else break;
  }
  /** an arm: the values pushed, then the call; a note may come from the dice */
  const notes = (from: number) => {
    const out: EffectNote[] = [];
    let pushed: EffectNote['note'][] = [], words: number[] = [];
    for (let p = from; p < 0x6342; ) {
      const op = r.w(p);
      if (op === 0x4878) { pushed.push(r.w(p + 2)); p += 4; }
      else if (op === 0x3f3c) { words.push(r.w(p + 2)); p += 4; }
      else if (op === 0x4eba) { pushed.push({ from: words[1]!, to: words[0]! }); words = []; p += 4; }
      else if (op === 0x4eac) {
        const [side, velocity, length, instrument, note] = pushed.slice(-5) as [number, number, number, number, EffectNote['note']];
        out.push({ note, instrument, length, velocity, side });
        pushed = [];
        p += 4;
      } else if (op === 0x6000 || (op & 0xff00) === 0x6000 || op === 0x4cdf) break;
      else p += op === 0x4fef ? 4 : 2;
    }
    return out;
  };
  const table = new Map<number, EffectNote[]>();
  for (let n = above + 1; n < below; n++) table.set(n, notes(0x612e));
  for (const [n, at] of arms) table.set(n, notes(at));

  r.need(0x972a, 0x0c44);
  r.need(0x973a, 0x0c44);
  const fxBelow = r.s(0x972c), musicAbove = r.s(0x973c);

  // the map's song: thresholds on the map number less one, the last name for the rest
  r.need(0x8d70, 0x0c44);
  r.need(0x8d76, 0x0c44);
  const special = [r.w(0x8d72), r.w(0x8d78)], standsFor = root[0x8d7d]!;
  const steps: [number, string][] = [];
  let limit: number | null = null, last = '';
  for (let p = 0x8ed8; p < 0x8f6e; p += 2) {
    if (r.w(p) === 0x0c44) { limit = r.s(p + 2); p += 2; }
    else if (r.w(p) === 0x487a) {
      if (limit === null) last = r.name(p); else steps.push([limit, r.name(p)]);
      limit = null;
      p += 2;
    }
  }
  if (!last || !steps.length) throw new Error('MM3 sound: the songs of the maps were not found');

  const ov5 = reader(overlays[5]!);
  const services = Object.fromEntries(Object.entries(SERVICE_SITES).map(([k, at]) => [k, ov5.name(at)])) as Record<ServiceSong, string>;
  services.roster = reader(overlays[3]!).name(0x91c);   // the roster screen's own song (overlay 3)

  return {
    periods: root.slice(0x3c76, 0x3c76 + 0x202),
    allowed: (n, effects, music) => (effects && n < fxBelow) || (n > musicAbove && music),
    effect: n => table.get(n) ?? [],
    mapSong(map) {
      let d = map - 1;
      if (special.includes(d)) d = standsFor;
      return steps.find(([below2]) => d < below2)?.[1] ?? last;
    },
    services,
    theme: reader(overlays[1]!).name(0x15c),
    effectsFile: r.name(0x63d2),
  };
}
