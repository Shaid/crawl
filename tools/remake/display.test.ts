/** The display simulation's logic (display.ts) and its presenter with a fake canvas / renderer (crt-view.ts): settings, URL override, pointer mapping through curvature, off = passthrough. */
import { describe, it, expect } from 'vitest';
import { DISPLAY_PROFILE_PRESETS, type RetroDisplayOptions, type RetroDisplayRenderer } from '@seer-project/retro-display';
import { parseDisplay, parseChoice, urlProfile, effectiveChoice, withChoice, rendererOptions, curveUv, toSurfaceCurved, upscalePlan, gameLines, PROFILES, DEFAULT_DISPLAY, type DisplaySettings } from './display';
import { loadSettings, saveSettings } from './settings';
import { memoryKV } from './slots';
import { toSurface } from './viewhost';
import { CrtPresenter } from './crt-view';

describe('display settings', () => {
  it('parse checks every field: unknown profile = off, knobs clamped, junk dropped', () => {
    expect(parseChoice({ profile: 'crt-slot-mask', knobs: { curvature: 3, glow: -1, brightness: 1.3, bogus: 1, vignette: 'x' } }))
      .toEqual({ profile: 'crt-slot-mask', knobs: { curvature: 1, glow: 0, brightness: 1.3 } });
    expect(parseChoice({ profile: 'plasma' })).toEqual({ profile: 'none', knobs: {} });
    expect(parseDisplay(null)).toEqual(DEFAULT_DISPLAY);
    expect(parseDisplay({ global: { profile: 'lcd-subpixel' }, byTitle: { mm2: { profile: 'crt-aperture-grille', knobs: { curvature: 0.2 } } } }))
      .toEqual({ global: { profile: 'lcd-subpixel', knobs: {} }, byTitle: { mm2: { profile: 'crt-aperture-grille', knobs: { curvature: 0.2 } } } });
  });
  it('persists with the shell settings; old settings without it load as off', () => {
    const kv = memoryKV();
    expect(loadSettings(kv).display).toEqual(DEFAULT_DISPLAY);
    kv.set('crawl.shell.settings', JSON.stringify({ region: 'NTSC', scale: 'integer' }));
    expect(loadSettings(kv).display.global.profile).toBe('none');
    const display: DisplaySettings = { global: { profile: 'crt-shadow-mask', knobs: { curvature: 0.4 } }, byTitle: { blackcrypt: { profile: 'none', knobs: {} } } };
    saveSettings(kv, { ...loadSettings(kv), display });
    expect(loadSettings(kv).display).toEqual(display);
  });
  it('URL override: ?crt=<profile>, off / 0 = off, unknown ignored', () => {
    expect(urlProfile('?crt=crt-aperture-grille&launch=mm2')).toBe('crt-aperture-grille');
    expect(urlProfile('?crt=off')).toBe('none'); expect(urlProfile('?crt=0')).toBe('none');
    expect(urlProfile('?crt=hdr')).toBeNull(); expect(urlProfile('?launch=mm2')).toBeNull();
  });
  it('effective choice: URL over the title override over global; a URL profile keeps sliders only of the same profile', () => {
    const d: DisplaySettings = { global: { profile: 'crt-shadow-mask', knobs: { glow: 0.5 } }, byTitle: { mm1: { profile: 'lcd-subpixel', knobs: { maskIntensity: 0.1 } } } };
    expect(effectiveChoice(d, 'mm2')).toEqual(d.global);
    expect(effectiveChoice(d, 'mm1')).toEqual(d.byTitle.mm1);
    expect(effectiveChoice(d, 'mm2', 'crt-shadow-mask')).toEqual(d.global);
    expect(effectiveChoice(d, 'mm2', 'crt-slot-mask')).toEqual({ profile: 'crt-slot-mask', knobs: {} });
    expect(effectiveChoice(d, 'mm1', 'none').profile).toBe('none');
  });
  it('withChoice: per title adds an override; a global choice drops that title override and keeps the others', () => {
    const c = { profile: 'crt-slot-mask' as const, knobs: {} };
    const a = withChoice(DEFAULT_DISPLAY, 'mm2', c, true);
    expect(a.byTitle.mm2).toEqual(c); expect(a.global.profile).toBe('none');
    const b = withChoice({ ...a, byTitle: { ...a.byTitle, mm1: c } }, 'mm2', { profile: 'lcd-subpixel', knobs: {} }, false);
    expect(b.global.profile).toBe('lcd-subpixel'); expect(Object.keys(b.byTitle)).toEqual(['mm1']);
  });
  it('profile none = no renderer options (passthrough); others carry the profile and the moved sliders only', () => {
    expect(rendererOptions({ profile: 'none', knobs: { curvature: 0.5 } })).toBeNull();
    expect(rendererOptions({ profile: 'crt-shadow-mask', knobs: { curvature: 0.5 } })).toEqual({ profile: 'crt-shadow-mask', curvature: 0.5 });
    for (const p of PROFILES) expect(DISPLAY_PROFILE_PRESETS[p]).toBeDefined();   // the package knows every profile we offer
  });
});

describe('pointer mapping through curvature', () => {
  const rect = { left: 40, top: 10, width: 960, height: 600 };
  it('curvature 0 is the shell mapping exactly', () => {
    for (const [x, y] of [[40, 10], [41.7, 300], [999.9, 609.9], [520, 310]]) expect(toSurfaceCurved(rect, x, y, 320, 200, 0)).toEqual(toSurface(rect, x, y, 320, 200));
  });
  it('the shader remap: the centre is fixed, it pushes outwards, symmetric', () => {
    expect(curveUv(0.5, 0.5, 1)).toEqual({ u: 0.5, v: 0.5 });
    const a = curveUv(0.8, 0.7, 0.5); expect(a.u).toBeGreaterThan(0.8); expect(a.v).toBeGreaterThan(0.7);
    const b = curveUv(0.2, 0.3, 0.5); expect(b.u).toBeCloseTo(1 - a.u, 12); expect(b.v).toBeCloseTo(1 - a.v, 12);
    // the GLSL formula, written out: cc = uv*2-1; cc *= 1 + a*0.3*dot(cc,cc); uv = cc*0.5+0.5
    const cc = [0.6, 0.4], k = 1 + 0.5 * 0.3 * (0.36 + 0.16); expect(a.u).toBeCloseTo(cc[0] * k * 0.5 + 0.5, 12); expect(a.v).toBeCloseTo(cc[1] * k * 0.5 + 0.5, 12);
  });
  it('a click lands on the game pixel the screen shows there: for every 7th source pixel, the screen point drawing its centre maps back to it', () => {
    const W = 320, H = 200, amt = 0.6;
    // invert the remap numerically (Newton per axis pair) to find where the shader draws a source uv, then click there
    const screenOf = (su: number, sv: number) => {
      let u = su, v = sv;
      for (let i = 0; i < 30; i++) { const f = curveUv(u, v, amt), e = 1e-6, fu = curveUv(u + e, v, amt), fv = curveUv(u, v + e, amt);
        const a = (fu.u - f.u) / e, b = (fv.u - f.u) / e, c = (fu.v - f.v) / e, d = (fv.v - f.v) / e, det = a * d - b * c, ru = su - f.u, rv = sv - f.v;
        u += (d * ru - b * rv) / det; v += (a * rv - c * ru) / det; }
      return { u, v };
    };
    let n = 0;
    for (let y = 0; y < H; y += 7) for (let x = 0; x < W; x += 7) {
      const s = screenOf((x + 0.5) / W, (y + 0.5) / H);
      expect(toSurfaceCurved(rect, rect.left + s.u * rect.width, rect.top + s.v * rect.height, W, H, amt)).toEqual({ x, y }); n++;
    }
    expect(n).toBeGreaterThan(1000);
  });
  it('a press on the black border is no click; a release there is clamped to the edge', () => {
    // the corner of the screen samples outside the source with curvature on
    expect(toSurfaceCurved(rect, rect.left + 1, rect.top + 1, 320, 200, 0.8)).toBeNull();
    expect(toSurfaceCurved(rect, rect.left + 1, rect.top + 1, 320, 200, 0.8, true)).toEqual({ x: 0, y: 0 });
    expect(toSurfaceCurved(rect, rect.left + rect.width - 1, rect.top + rect.height - 1, 320, 200, 0.8, true)).toEqual({ x: 319, y: 199 });
  });
});

describe('upscale plan', () => {
  it('two input rows per game line (one scanline period each), whole column factor near the displayed width', () => {
    expect(upscalePlan(320, 200, 200, 1280, 800, 1)).toEqual({ upW: 1280, upH: 400, smoothRows: false, pixelated: true });
    expect(upscalePlan(320, 200, 200, 640, 400, 1)).toEqual({ upW: 640, upH: 400, smoothRows: false, pixelated: true });
    const f = upscalePlan(320, 200, 200, 1000, 625, 1); expect(f.upW).toBe(960); expect(f.upH).toBe(400); expect(f.pixelated).toBe(false);
    expect(upscalePlan(320, 200, 200, 640, 400, 2).upW).toBe(1280);   // device pixels, not CSS pixels
    expect(upscalePlan(320, 200, 200, 100, 62, 1).upW).toBe(320);      // never below 1x
    expect(upscalePlan(320, 200, 200, 99999, 62000, 1).upW).toBeLessThanOrEqual(4096);
  });
  it('a hi-res remaster screen keeps the game lines (200 over 600 rows, smoothed)', () => {
    expect(gameLines(960, 600)).toBe(200); expect(gameLines(320, 210)).toBe(210); expect(gameLines(320, 200)).toBe(200);
    expect(upscalePlan(960, 600, gameLines(960, 600), 1440, 900, 1)).toEqual({ upW: 960, upH: 400, smoothRows: true, pixelated: false });
  });
});

describe('presenter (fake canvas and renderer)', () => {
  const fakeCanvas = (w = 320, h = 200) => {
    const draws: unknown[][] = [];
    const ctx = { imageSmoothingEnabled: true, imageSmoothingQuality: 'low', clearRect() {}, drawImage: (...a: unknown[]) => { draws.push(a); } };
    const doc = { createElement: () => fakeCanvas(0, 0).c };
    const c = { width: w, height: h, className: 'viewport', style: {} as Record<string, string>, ownerDocument: doc, getContext: () => ctx } as unknown as HTMLCanvasElement;
    return { c, draws, ctx };
  };
  const fakeRenderer = (log: { opts: RetroDisplayOptions[]; renders: HTMLCanvasElement[] }) => (o?: RetroDisplayOptions): RetroDisplayRenderer => {
    log.opts.push(o!); const canvas = fakeCanvas(0, 0).c;
    return { canvas, render: s => { log.renders.push(s as HTMLCanvasElement); }, setOptions: n => { log.opts.push(n); }, dispose() {} };
  };
  it('off: the source canvas stays, no renderer is made, render does nothing', () => {
    const log = { opts: [], renders: [] }, { c } = fakeCanvas(), p = new CrtPresenter(c, fakeRenderer(log));
    p.set({ profile: 'none', knobs: { curvature: 1 } }); p.render(640, 400, 1);
    expect(p.shown).toBe(c); expect(p.active).toBe(false); expect(p.curvature).toBe(0); expect(log.opts).toEqual([]); expect(log.renders).toEqual([]);
  });
  it('on: the renderer canvas is shown, fed an upscaled copy at 2 rows per line, and its curvature drives the pointer', () => {
    const log = { opts: [] as RetroDisplayOptions[], renders: [] as HTMLCanvasElement[] }, { c } = fakeCanvas(), p = new CrtPresenter(c, fakeRenderer(log));
    p.set({ profile: 'crt-aperture-grille', knobs: { curvature: 0.3 } });
    expect(p.active).toBe(true); expect(p.shown).not.toBe(c); expect(p.curvature).toBe(0.3);
    p.render(960, 600, 1);
    expect(log.renders.length).toBe(1); expect(log.renders[0].width).toBe(960); expect(log.renders[0].height).toBe(400);
    expect(p.shown.style.width).toBe('960px'); expect(p.shown.style.imageRendering).toBe('auto');
    p.set({ profile: 'none', knobs: {} }); expect(p.shown).toBe(c);
  });
  it('no WebGL2: the error is kept and the plain canvas stays', () => {
    const { c } = fakeCanvas(), p = new CrtPresenter(c, () => { throw new Error('retro-display: WebGL2 unavailable'); });
    p.set({ profile: 'crt-shadow-mask', knobs: {} }); p.render(640, 400, 1);
    expect(p.shown).toBe(c); expect(p.active).toBe(false); expect(p.error).toMatch(/WebGL2/);
  });
});
