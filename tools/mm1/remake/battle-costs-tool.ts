/**
 * Regenerates battle-costs.ts (`npx tsx tools/mm1/remake/battle-costs-tool.ts [seeds] [keys]`): the mean number of instructions the interpreter executes between
 * two consecutive stub calls of a battle (the rule code the ports do not count), measured on image runs (`mm1Oracle.image`) of seeded debug encounters played by the
 * census keys. Needs the user's files; writes the integer table only.
 */
import { writeFileSync } from 'node:fs';
import { Mm1Engine, mm1Oracle, type Mm1World } from './engine.ts';
import { haveRetail, retailFiles } from './node-files.ts';

type Ev = [string, number, number, number];
const seeds = +(process.argv[2] ?? 12), perSeed = +(process.argv[3] ?? 160);
if (!haveRetail()) { console.error('no retail files'); process.exit(1); }
const W = Mm1Engine.load(retailFiles(), 'dosega') as Mm1World;
const gaps = new Map<string, number[]>();
const waits: number[] = [];
const add = (k: string, v: number) => { (gaps.get(k) ?? gaps.set(k, []).get(k)!).push(v); };
const norm = (n: string) => n.replace(/^port:/, "").replace(/^snd:/, "");
if (process.env.NAMES) { }
const HAND = new Set([0x50, 0x51, 0x55, 0x01, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36]);

function process_(tr: Ev[]) {
  // collapse: a wait is the first mykbhit at ret 0x4589 .. the noteoff stub; events nested inside another's window (machdelay inside delay) are dropped
  const evs: { n: string; s: number; e: number }[] = [];
  let polls = 0, inWait: { s: number } | null = null;
  for (let i = 0; i < tr.length; i++) {
    const [name, s, e, ret] = tr[i];
    if (name === 'mykbhit' && ret === 0x4589) { if (!inWait) { inWait = { s }; polls = 0; } else polls++; continue; }
    if (name === 'mygetch' && ret === 0x45a3) continue;
    if (name === 'snd:noteoff' && inWait) { evs.push({ n: 'wait_', s: inWait.s, e }); waits.push(e - inWait.s - 8 * polls); inWait = null; continue; }
    const last = evs[evs.length - 1];
    if (last && s >= last.s && e <= last.e && name === 'machdelay') continue;
    if (name === 'machdelay' || name === 'mykbhit' || name === 'mygetch' || name === 'readpix' || name === 'puts') continue;
    evs.push({ n: norm(name), s, e });
  }
  for (let i = 1; i < evs.length; i++) add(`${evs[i - 1].n}>${evs[i].n}`, evs[i].s - evs[i - 1].e);
}
for (let sd = 1; sd <= seeds; sd++) {
  mm1Oracle.image = true; mm1Oracle.portsOnly = true;
  const st = Mm1Engine.newGame(W, sd * 7919, {});
  let rs = sd; const rnd = (n: number) => { rs = (Math.imul(rs, 1103515245) + 12345) & 0x7fffffff; return (rs >>> 8) % n; };
  const pool = [..."AAAAAFFSSBBRDECCUQP123456", '\r', '\x1b', ' '].map(c => c.charCodeAt(0));
  for (let i = 0; i < perSeed && st.mode !== 'over'; i++) {
    const v = Mm1Engine.view(st);
    const inb = v.mode === 'greeting' || v.mode === 'battle';
    const key = v.mode === 'greeting' ? [0x41, 0x41, 0x52, 0x42][rnd(4)] : pool[rnd(pool.length)];
    const c = st.mode === 'explore' ? { kind: 'encounter' as const } : { kind: 'key' as const, key, polls: rnd(40) };
    mm1Oracle.trace = [];
    Mm1Engine.step(st, [c]);
    if ((inb || c.kind === 'encounter') && !(c.kind === 'key' && HAND.has(c.key))) process_(mm1Oracle.trace as Ev[]);
    mm1Oracle.trace = undefined;
  }
}
mm1Oracle.image = false;
const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const mean = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
const all: number[] = [];
const rows = [...gaps.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, v]) => { const m = mean(v); all.push(...v); return [k, m, v.length] as const; });
const dflt = mean(all);
const body = rows.map(([k, m]) => `  '${k}': ${m},`).join('\n');
const spread = waits.length ? `${Math.min(...waits)}..${Math.max(...waits)} (median ${med(waits)})` : 'none';
console.log(`${rows.length} pairs, ${all.length} gaps, default ${dflt}; wait_ instructions beyond 8 per poll: ${spread}`);
const src = `/**
 * Instruction counts the live battle driver (battle-driver.ts) puts on the sound clock where the interpreter counted them and the rule ports do not
 * (\`rt-port-mm1-battle\`; docs/mm1/remake-plan.md "Run-time ports, P3 control flow").
 *
 * The screen ports report their own counts exactly (\`Scr.n\`). The rule code between two screen / sound / key calls is charged the *mean* number (the gaps are often bimodal, a median would lose the totals the clock needs) of instructions
 * the interpreter executed between the same two calls in image runs of whole battles (\`battle-costs-tool.ts\`: ${seeds} seeded debug encounters played by the census keys);
 * \`wait_\` is charged by its arithmetic (a poll that finds no key is 8 instructions, the key's tail \`WAIT_KEY_INSNS\`). The table holds integers only (counts of the
 * game's instructions), no bytes of the game. A sound starts at the first timer tick after the clock at its call, so a cost error flips a start only when the call lies
 * within the error of a tick boundary; the engine parity test (\`port-parity.test.ts\`) bounds the clock difference against the image path.
 * Generated; do not edit by hand.
 */
/** instructions of one \`wait_\` poll that found no key (or, js, mov, adc, mov, jmp, then the next iteration's inc and call) */
export const WAIT_POLL_INSNS = 8;
/** from the first \`mykbhit\` of a wait (key at once) to the end of its \`Noteoff_\` call, measured: ${spread} */
export const WAIT_KEY_INSNS = ${waits.length ? med(waits) : 39};
/** \`prev>next\` -> mean instructions between the two calls */
export const GAPS: Record<string, number> = {
${body}
};
/** a pair the table does not hold: the mean of all gaps */
export const DEFAULT_GAP = ${dflt};
export const gapCost = (prev: string, next: string): number => prev === 'pending' ? 0 : GAPS[\`\${prev}>\${next}\`] ?? DEFAULT_GAP;
`;
writeFileSync(new URL('./battle-costs.ts', import.meta.url), src);
