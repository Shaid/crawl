/**
 * Wizardry 6 (Amiga): the screens of character creation, LAB_123C (CODE+0x2fb10) and everything it draws (game-rules section 37, pass 32).
 * Original TypeScript derived from the disassembly only, harness-checked against Bane's own code under Unicorn (`oracle/creation.py`,
 * `__tests__/creation-screens.test.ts`): the 320 x 200 display and the pointer region table at every wait, the roster file, the record buffer,
 * the generator state and the sounds.
 *
 * The rules are chargen.ts `Creation` (game-rules section 13), driven here by the game's own inputs; this module draws and reads:
 *  - race, gender and class menus LAB_119A / LAB_119C / LAB_119E, the attribute screen LAB_11A2, the karma roll LAB_11B8, the portrait
 *    LAB_122E (training.ts), the skill pages LAB_10FE (LAB_10B8 is the sheet's page drawing), the spell pick LAB_1144 / LAB_111D and the
 *    save question.
 *
 * All text is the user's messages; the creation tables are read from the user's `Bane` (chargen.ts `readChargenTables`).
 */
import { Creation, type ChargenTables } from './chargen';
import type { W6Rng } from './rules';
import { blankLine } from './combat-screen';
import { printMessage, type W6Win } from './screen';
import { MD, hitRegion, regionsOf } from './combat-menu';
import {
  TR, W, w, text, mouse, region, stats, pools, attributes, input, menu, title, clearTitle, portraitPick, type TrCtx, type TrGen, type TrWait, type Wins,
} from './training';
import { num, type SheetCtx } from './sheet';
import { drawSkillPage, SKILL_MSG } from './sheet-skill';
import { pickPanelFrame, listFrame, spellList } from './sheet-magic';

/** message ids */
export const CR_MSG = {
  race: 0x450, gender: 0x451, cls: 0x452, raceTitle: 0x45c, genderTitle: 0x45d, clsTitle: 0x45e, attr: 0x460, attr2: 0x454, attr3: 0x455,
  done: 0x456, karma: 0x457, skills: 0x262, spell: 0x2bf, save: 0x44f, saveYesNo: 0x45a, realm: 0xf6e, noRealm: 0xf74,
} as const;
/** A4 displacement of the spell table (82 x 6 bytes) */
const SPELL_TABLE = -31698;

export interface CreationDeps {
  tables: ChargenTables;
  /** ReadSection(1, id): the 74-byte item record */
  item(id: number): Uint8Array;
  /** the run's generator (the game's one stream) */
  rng: W6Rng;
}

const trunc = Math.trunc;

/** LAB_123C(name, slot), on the windows LAB_1285 made: top the record screen, low the command window, panel the list window */
export function creationScreens(deps: CreationDeps) {
  return function* (c: TrCtx, wins: Wins, name: string, slot: number): TrGen<void> {
    const { s, m, a4 } = c, { top, low, panel } = wins;
    const cg = new Creation(deps.tables, deps.item, deps.rng, name, false);
    const at = a4 + TR.record;
    /** the record as the game holds it at this point */
    const mirror = () => cg.rec.forEach((b, k) => m.w8(at + k, b));
    const sheet = { s, m, a4, msg: c.msg, fx: c.fx } as unknown as SheetCtx;
    const sound = (n: number) => c.fx.push(['jt-32634', n.toString(16).padStart(4, '0')]);
    const say = (win: W6Win, id: number, x: number, y: number, colour = 0x12) => { s.gotoxy(win, x, y); printMessage(s, id, win, colour, c.msg); };
    const clear = (win: W6Win) => { s.fill(win, 0x20, 3, 0); s.redraw(win); };
    const bonus = () => { w(c, TR.karma, cg.pool); attributes(c, top); };

    mirror();
    for (let y = 1; y <= 3; y++) { s.gotoxy(top, 1, y); s.putsTile(top, '   ', 3); }   // LAB_1086: the portrait's place
    stats(c, top);
    w(c, TR.karma, 0xffff);
    attributes(c, top);

    /** LAB_119A / 119C / 119E: the line under the screen, the title, the list in the panel */
    function* choose(prompt: 'race' | 'gender' | 'class', msgId: number, x: number, titleId: number, base: number, flags: number[]): TrGen<number> {
      clear(low);
      say(low, msgId, x, 1);
      clear(panel);
      title(c, top, titleId);
      const k = yield* menu(c, panel, base, [...flags, -1], 1, 1, 10, 11, 5, 0, prompt);
      clearTitle(c, top);
      clear(panel);
      return k;
    }

    const race = yield* choose('race', CR_MSG.race, 9, CR_MSG.raceTitle, 0x64, new Array<number>(11).fill(1));
    cg.choose(race);
    s.gotoxy(top, 15, 1); s.putsText(top, text(c, 0x64 + race), 1);
    mirror();
    attributes(c, top);

    const gender = yield* choose('gender', CR_MSG.gender, 10, CR_MSG.genderTitle, 0x8c, [1, 1]);
    s.gotoxy(top, 13, 1); s.putText(top, text(c, 0x8c + gender)[0] ?? 0, 1); s.putText(top, 0x2d, 1);
    cg.choose(gender);                                  // the gender's changes, the bonus pool and the class gate
    mirror();
    attributes(c, top);                                 // drawn once before the pool is rolled
    bonus();

    const cls = yield* choose('class', CR_MSG.cls, 7, CR_MSG.clsTitle, 0x78, cg.offered());
    s.gotoxy(top, 13, 2); s.putsText(top, text(c, 0x78 + cls), 1);
    const rolled = cg.pool;
    cg.choose(cls);
    mirror();
    // LAB_1158 redraws at every point it charges, and draws no pool line below zero: a raise past the pool leaves the last one (0) on screen
    if (cg.pool < 0 && rolled >= 0) { w(c, TR.karma, 0); attributes(c, top); }
    bonus();

    yield* attributeScreen();
    yield* karmaRoll();

    // LAB_11C0 then LAB_122E
    cg.karma(true);
    mirror();
    yield* portraitPick(c, wins);
    cg.rec[412] = m.u8(at + 412);
    cg.command(5);                                      // the starting items; then the first skill page or the first spell pick
    mirror();
    stats(c, top);

    yield* skillPages();
    yield* spellPicks();

    // the save question
    clear(low);
    say(low, CR_MSG.save, 6, 1);
    const k = yield* menu(c, low, CR_MSG.saveYesNo, [1, 1, -1], low.cx + 1, 1, 4, 1, 5, 0, 'confirm');
    cg.choose(k);
    if (cg.saved) {
      c.write(slot, cg.rec.slice());
      m.w8(a4 + TR.flags + slot, 1);
    }

    /** LAB_11A2: seven attributes (not the eighth) take the bonus points */
    function* attributeScreen(): TrGen<void> {
      clear(low);
      say(low, CR_MSG.attr, 7, 1);
      say(low, CR_MSG.attr2, 1, 2);
      low.cx = (low.cx + 2) & 0xff;
      printMessage(s, CR_MSG.attr3, low, 0x12, c.msg);
      const marker = (ch: number) => { s.gotoxy(top, 7, cg.cursor + 5); s.putText(top, ch, 7); };
      marker(0x62);
      [1, 2, 0x15, 0x16].forEach((x, k) => region(c, k, low.x + x, low.y + 2, low.x + x, low.y + 2));
      region(c, 4, 0xff, 0, 0, 0);
      let k = 0;
      do {
        s.gotoxy(low, 12, 3);
        if (cg.pool === 0) {
          printMessage(s, CR_MSG.done, low, 0x12, c.msg);
          region(c, 4, low.x + 0x12, low.y + 3, low.x + 0x12, low.y + 3);
          region(c, 5, 0xff, 0, 0, 0);
        } else {
          while (low.cx < 0x26) s.putTile(low, 0x20, 3);
          region(c, 4, 0xff, 0, 0, 0);
        }
        const r = yield* input(c, 'attr');
        k = r.click ? [1, 3, 2, 4, 5][r.k] ?? r.k : r.k;
        if (k === 1 || k === 3) {
          const before = cg.pool;
          cg.command(k);
          mirror();
          if (cg.pool !== before) { sound(1); bonus(); } else sound(0);
        } else if (k === 2 || k === 4) {
          marker(0x20);
          cg.command(k);
          marker(0x62);
        }
        if (k === 5 && cg.pool > 0) sound(0);
      } while (k !== 5 || cg.pool > 0);
      marker(0x20);
      // LAB_123A: the derived values, drawn before the karma is rolled; `command` also makes the first roll
      const karma = cg.rec[307]!;
      cg.command(5);
      mirror();
      m.w8(at + 307, karma);
      bonus();
    }

    /** LAB_11B8: the roll runs until Return, or in mouse mode a click */
    function* karmaRoll(): TrGen<void> {
      clear(low);
      say(low, CR_MSG.karma, 9, 1);
      const show = () => { m.w8(at + 307, cg.rec[307]!); s.gotoxy(top, 5, 12); num(sheet, top, cg.rec[307]!, 2, 1); };
      const spin = () => { cg.karma(false); show(); };
      show();
      for (;;) {
        if (mouse(c)) { region(c, 0, 0, 0, 0x27, 0x18); region(c, 1, 0xff, 0, 0, 0); }
        const inp = yield { kind: 'karma', prompt: 'karma', regions: regionsOf(m, a4), spin } satisfies TrWait;
        for (let i = 0; i < ((inp as { polls?: number }).polls ?? 0); i++) spin();
        if ('key' in inp) { if ((inp.key & 0xff) === 13) break; } else if ('click' in inp && W(c, MD.mouse) === 1) {
          const k = hitRegion(m, a4, inp.click[0], inp.click[1]);
          w(c, MD.click, k >= 0 ? 1 : 0);
          if (k >= 0) break;
        }
        spin();
      }
      attributes(c, top);
    }

    /** LAB_10FE with LAB_10B8 (the page) and LAB_10A1 (its input) */
    function* skillPages(): TrGen<void> {
      if (cg.stage !== 'skill') return;
      clear(low);
      const win = s.create(0x14, 4, 0x14, 0x10, 0x19, -1, 0, 0);
      const strings = deps.tables.skills[cls] ?? [];
      while (cg.stage === 'skill') {
        drawSkillPage(sheet, win, at, strings, cg.page, []);
        yield* skillPage(win);
        mirror();
      }
      s.destroy(win, 0);
    }

    function* skillPage(win: W6Win): TrGen<void> {
      clear(low);
      say(low, CR_MSG.skills, 7, 1);
      say(low, SKILL_MSG.keys, 2, 2);
      low.cx = (low.cx + 3) & 0xff;
      printMessage(s, SKILL_MSG.keys2, low, 0x12, c.msg);
      [2, 3, 0x16, 0x17].forEach((x, k) => region(c, k, low.x + x, low.y + 2, low.x + x, low.y + 2));
      region(c, 4, low.x + 13, low.y + 3, low.x + 13, low.y + 3);
      region(c, 5, 0xff, 0, 0, 0);
      const marker = (ch: number, colour: number) => { s.gotoxy(win, 15, cg.cursor + 3); s.putText(win, ch, colour); };
      const shown = (y: number, v: number) => { s.gotoxy(win, 16, y); num(sheet, win, v, 3, 1); };
      marker(0x64, 4);
      for (;;) {
        s.gotoxy(low, 7, 3);
        printMessage(s, cg.pts > 0 ? SKILL_MSG.more : SKILL_MSG.none, low, 0x12, c.msg);
        const x = low.x + (cg.pts > 0 ? 13 : 18);
        region(c, 4, x, low.y + 3, x, low.y + 3);
        const r = yield* input(c, 'skill');
        const k = r.click ? [1, 3, 2, 4, 5][r.k] ?? r.k : r.k;
        // a page with no skill to list takes only the leave command (the game would use a stale table entry: not modelled)
        if (cg.count === 0 && k !== 5) continue;
        if (k === 1 || k === 3) {
          const before = cg.pts;
          cg.command(k);
          if (cg.pts !== before) { sound(1); mirror(); shown(cg.cursor + 3, cg.rec[308 + cg.list[cg.cursor]!]!); shown(14, cg.pts); } else sound(0);
        } else if (k === 2 || k === 4) {
          marker(0x20, 7);
          cg.command(k);
          marker(0x64, 4);
        } else if (k === 5) {
          marker(0x20, 7);
          cg.command(5);
          return;
        }
      }
    }

    /** LAB_123C's spell loop with LAB_1144: one pick per grant; the pools show 999 while the list is up */
    function* spellPicks(): TrGen<void> {
      while (cg.stage === 'spell') {
        const known = new Uint8Array(12);
        for (const id of cg.candidates) known[id >> 3]! |= 1 << (id & 7);
        known.forEach((b, k) => m.w8(at + 392 + k, b));
        s.fill(low, 0x20, 3, 0);
        s.begin(low);
        say(low, CR_MSG.spell, 1, 1);
        s.end(low);
        for (let k = 0; k < 6; k++) m.w16(at + 40 + 4 * k, 999);
        let id = -1;
        while (id === -1) id = yield* spellPick();
        cg.pickSpell(id);
        mirror();
        pools(c, top);                                  // LAB_1081: the pools with what the spell added
      }
    }

    /** LAB_111D: the realm, then a spell of it; -1 when left */
    function* spellPick(): TrGen<number> {
      const win = s.create(0x14, 4, 0x14, 0x10, 0x16, -1, 0, 0);
      const list = s.create(0x15, 7, 0x13, 8, 0x17, -1, 0, 0);
      s.fill(list, 0x20, 3, 0);
      pickPanelFrame(sheet, win);
      listFrame(sheet, list, 1);
      s.redraw(low);
      const cellOf = (k: number) => ({ x: trunc(k / 3) * 10 + 1, y: (k % 3) * 2 + 14 });
      for (let k = 0; k < 6; k++) { const { x, y } = cellOf(k); region(c, k, top.x + x, top.y + y, top.x + x, top.y + y); }
      region(c, 6, win.x + 1, win.y + 12, win.x + 1, win.y + 12);
      const pen = (k: number) => W(c, TR.pens + 2 * k);
      const glyph = (at_: W6Win, x: number, y: number) => { s.gotoxy(at_, x, y); s.putText(at_, 0x63, 5); };
      /** LAB_1104: a realm's icon back on the screen, or the panel's cancel cell */
      const restore = (k: number) => {
        if (k === -1) { s.gotoxy(win, 1, 12); s.putTile(win, 0x22, 2); }
        else { const { x, y } = cellOf(k); s.gotoxy(top, x, y); s.putTile(top, k + 0x23, 2); }
      };
      /** LAB_1114: the candidates of `realm` (record +392 holds them) */
      const spellsOf = (realm: number) => {
        const out: number[] = [];
        for (let k = 0; k < 82; k++) if (m.u8(a4 + SPELL_TABLE + 6 * k) === realm && ((m.u8(at + 392 + (k >> 3)) >> (k & 7)) & 1)) out.push(k);
        return out;
      };
      const gone = () => { s.destroy(win, 0); s.destroy(list, 0); };
      let realm = 0, count = 0, spells: number[] = [];
      for (;;) {
        region(c, 7, 0xff, 0, 0, 0);
        let redraw = true, k = 0;
        do {
          if (redraw) {
            if (realm === -1) {
              glyph(win, 1, 12);
              blankLine(s, win, 11, 12, 18, 12);
              say(win, CR_MSG.noRealm, 11, 12, 9);
              blankLine(s, win, 6, 14, 8, 14);
              count = -1;
              listFrame(sheet, list, 1);
            } else {
              const { x, y } = cellOf(realm);
              glyph(top, x, y);
              blankLine(s, win, 11, 12, 18, 12);
              say(win, CR_MSG.realm + realm, 11, 12, pen(realm));
              blankLine(s, win, 6, 14, 8, 14);
              spells = spellsOf(realm);
              count = spells.length;
              spellList(sheet, list, realm, 0, 0, count, spells);
            }
            redraw = false;
          }
          const r = yield* input(c, 'realm');
          k = r.k;
          if (r.click) {
            if (k === realm) k = 5;
            else {
              restore(realm);
              if (k < 6) { realm = k; k = 0; } else { realm = -1; k = 5; count = -1; }
              redraw = true;
            }
          } else if (k === 1) {
            if (realm === -1) { restore(realm); realm = 4; redraw = true; } else if (realm - 3 >= 0) { restore(realm); realm -= 3; redraw = true; }
          } else if (k === 2) {
            if (realm !== -1 && realm % 3 > 0) { restore(realm); realm--; redraw = true; }
          } else if (k === 3) {
            if (realm !== -1) { restore(realm); redraw = true; realm = realm + 3 < 6 ? realm + 3 : -1; }
          } else if (k === 4) {
            if (realm !== -1 && (realm % 3) + 1 < 3) { restore(realm); realm++; redraw = true; }
          }
        } while (k !== 5 || count === 0);
        if (realm === -1) { gone(); return -1; }
        restore(realm);
        let sel = 0, back = false;
        region(c, 7, list.x, list.y, list.x, list.y);
        region(c, 8, list.x, list.y + 6, list.x, list.y + 6);
        region(c, 9, list.x + 1, list.y + 3, list.x + 0x12, list.y + 3);
        region(c, 10, 0xff, 0, 0, 0);
        do {
          spellList(sheet, list, realm, sel, 1, count, spells);
          const cost = m.u8(a4 + SPELL_TABLE + 6 * spells[sel]! + 2);
          s.gotoxy(win, 6, 14);
          if (cost > W(c, TR.record + 40 + 4 * realm)) s.putsText(win, '***', pen(realm)); else num(sheet, win, cost, 3, pen(realm));
          const r = yield* input(c, 'list');
          k = r.k;
          if (r.click) {
            if (k < 6) { realm = k; k = 1; }
            else if (k === 6) { gone(); return -1; }
            else if (k === 7) k = 2;
            else if (k === 8) k = 4;
            else if (k === 9) k = 5;
          }
          if (k === 1) back = true;
          else if (k === 2) { if (sel > 0) sel--; }
          else if (k === 4) { if (sel + 1 < count) sel++; }
        } while (k !== 5 && !back);
        if (!back) { gone(); return spells[sel]!; }
      }
    }
  };
}
