/** The in-shell view: the program's own 320x200 screen on the shell's canvas; pointer and keys go to the program. */
import type { SurfaceKey, SurfacePointer, ViewContext, ViewSurface } from '../../remake/registry.ts';
import type { Eotb3Cmd, Eotb3View } from './engine.ts';
import { SOUND_RATE } from './sound.ts';
import { musicPlayer } from './music.ts';
import { eotb2PartyFile, partyNames } from '../../eotb2/remake/party-file.ts';

/** what the BIOS gives for the keys that are not a character */
const KEYS: Record<string, number> = {
  ArrowUp: 0x4800, ArrowDown: 0x5000, ArrowLeft: 0x4b00, ArrowRight: 0x4d00, Home: 0x4700, End: 0x4f00, PageUp: 0x4900, PageDown: 0x5100,
  Insert: 0x5200, Delete: 0x5300, F1: 0x3b00, F2: 0x3c00, F3: 0x3d00, F4: 0x3e00, F5: 0x3f00, F6: 0x4000, F7: 0x4100, F8: 0x4200,
  Enter: 13, NumpadEnter: 13, Escape: 27, Backspace: 8, Tab: 9,
};

interface Source { label: string; file: Uint8Array | null; names: string[] }
/** the second game's parties the shell has: a saved game of its remake in each slot, newest first */
const secondGameSaves = (ctx: ViewContext): Source[] => (ctx.otherSaves?.('eotb2') ?? []).flatMap(s => {
  const file = eotb2PartyFile(s.data);
  return file ? [{ label: `save ${s.name}`, file, names: partyNames(file) }] : [];
}).slice(0, 6);
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export function eotb3View(ctx: ViewContext): ViewSurface {
  ctx.canvas.width = 320;
  ctx.canvas.height = 200;
  const g = ctx.canvas.getContext('2d');
  if (!g) throw new Error('no canvas');
  const image = g.createImageData(320, 200);
  const cursor = ctx.canvas.style.cursor;
  ctx.canvas.style.cursor = 'none';
  const send = (c: Eotb3Cmd) => ctx.command(c);
  // the game's own saved games stay with the shell, as they would stay on the disk
  const kept = ctx.store?.get('disk');
  if (kept) {
    try { send({ kind: 'disk', files: JSON.parse(kept) as Record<string, string> }); } catch { ctx.setStatus('the saved games kept here could not be read'); }
  }
  let saved = -1;
  // where the menu's fourth line may take a party from; the file of the export comes with the first picture
  const sources = secondGameSaves(ctx);
  let onDisk: Uint8Array | null = null, chosen = -1, exported = false, first = true;
  // sounds asked for before this surface was there are not played
  let heard = -1;
  const music = musicPlayer('/assets/eotb3/dosvga/music', ctx.audio);
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.floor(v)));
  return {
    render(view) {
      const v = view as Eotb3View;
      if (first && v.partyFile && !sources.some(s => same(s.file!, v.partyFile!))) {
        exported = true;
        sources.unshift({ label: 'the file of the export', file: v.partyFile.slice(), names: partyNames(v.partyFile) });
      }
      first = false;
      if (v.partyFile !== onDisk) {
        onDisk = v.partyFile;
        chosen = sources.findIndex(s => !!onDisk && same(s.file!, onDisk));
      }
      for (let i = 0; i < 64000; i++) {
        const c = v.pixels[i]! * 3;
        for (let k = 0; k < 3; k++) image.data[4 * i + k] = (v.dac[c + k]! << 2) | (v.dac[c + k]! >> 4);
        image.data[4 * i + 3] = 255;
      }
      g.putImageData(image, 0, 0);
      ctx.canvas.style.cursor = v.maker ? 'default' : 'none';   // the maker draws no pointer of its own
      if (saved >= 0 && v.saved !== saved) {
        try { ctx.store?.set('disk', JSON.stringify(v.disk())); } catch { ctx.setStatus('no room to keep the saved game beyond this visit'); }
      }
      saved = v.saved;
      music.follow(v.music);
      for (const p of v.sounds) {
        if (heard < 0 || p.seq <= heard) continue;
        if (!p.id) ctx.audio?.stop();
        else {
          const pcm = v.sample(p.id);
          ctx.audio?.play({ channel: p.voice, pcm: Int8Array.from(pcm, b => b - 128), rate: SOUND_RATE, volume: 1, tag: 'eob3' });
        }
      }
      heard = v.sounds.length ? v.sounds[v.sounds.length - 1]!.seq : Math.max(heard, 0);
      if (v.stopped) ctx.setStatus(`the game's program stopped: ${v.stopped}`);
    },
    pointer(e: SurfacePointer) {
      const at = { kind: 'mouse' as const, x: clamp(e.x, 319), y: clamp(e.y, 199) };
      if (e.type === 'move' || e.button === 'middle') send(at);
      else send({ ...at, button: e.button, down: e.type === 'down' });
    },
    key(e: SurfaceKey) {
      if (e.ctrl || e.meta || e.alt) return false;
      const code = KEYS[e.code] ?? (e.key?.length === 1 && e.key.charCodeAt(0) >= 32 && e.key.charCodeAt(0) < 127 ? e.key.charCodeAt(0) : 0);
      if (!code) return false;
      if (e.type === 'down') send({ kind: 'key', code });
      return true;
    },
    switches() {
      // with nothing but the export's own file there is no choice to make
      if (sources.length < (exported ? 2 : 1)) return [];
      return sources.map((s, i) => ({ id: `party:${i}`, label: `Take over: ${s.label}`, on: i === chosen, tip: `The menu's fourth line takes these four: ${s.names.join(', ')}` }));
    },
    toggle(id) {
      const s = sources[Number(id.slice('party:'.length))];
      if (!s?.file) return;
      send({ kind: 'party-file', file: btoa(Array.from(s.file, c => String.fromCharCode(c)).join('')) });
      ctx.setStatus(`The menu's fourth line will take over: ${s.names.join(', ')}`);
    },
    dispose() { music.stop(); ctx.canvas.style.cursor = cursor; },
  };
}
