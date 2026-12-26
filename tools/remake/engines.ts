/**
 * THE registration point. To add a title: import its entry and add one line below.
 * (An entry is `{ id, title, dataDirs, engine, bind?, hints }`, see registry.ts; the title's own folder exports it, e.g. tools/blackcrypt/remake/shell-entry.ts.)
 */
import { Registry } from './registry';
import { bcEntry } from '../blackcrypt/remake/shell-entry';
import { mm2Entry } from '../mm2/remake/shell-entry';
import { w6Entry } from '../wizardry6/remake/shell-entry';
import { mm1Entry } from '../mm1/remake/shell-entry';
import { eotb1Entry } from '../eotb/remake/shell-entry';
import { eotb2Entry } from '../eotb2/remake/shell-entry';
import { lolEntry } from '../landsoflore/remake/shell-entry';
import { eotb3Entry } from '../eotb3/remake/shell-entry';
import { mm3Entry } from '../mm3/remake/shell-entry';
import { isharEntry } from '../ishar/remake/shell-entry';
import { gsfEntry } from '../gatewaytothesavagefrontier/remake/shell-entry';
import { tsfEntry } from '../treasureofthesavagefrontier/remake/shell-entry';
import { ap2Entry } from '../abandonedplaces2/remake/shell-entry';
import { theronsQuestEntry } from '../theronsquest/remake/shell-entry';
import { m1m2Entry } from '../mm1-on-mm2/shell-entry';

export const registry = new Registry([
  bcEntry,
  mm2Entry,
  w6Entry,
  mm1Entry,
  eotb1Entry,
  eotb2Entry,   // walking, level scripts, items, making a party, fights, camp, most spells, scrolls, wands, potions, sound, the ending
  eotb3Entry,   // the game's own scripts: menu, ready-made party, walking; no sound or party creation
  lolEntry,   // walking, doors, level scripts in part; walls only
  mm3Entry,   // indoors: walking, events, fights, items, casting, rest, town services but the guild; no outdoor view yet
  isharEntry,   // round 1: Ishar 1 boots its own scripts and walks
  gsfEntry,   // walking, scripts, camp, dungeon fights without spells
  tsfEntry,   // walking and first scripts; no party or fights
  ap2Entry,   // exploring, items, party making, monsters and melee; no missiles or spells
  theronsQuestEntry,   // exploring with one hand: doors, switches, objects; no champions or combat
  m1m2Entry,   // dev: MM1 on the MM2 engine (non-canonical), needs both titles' files
]);
