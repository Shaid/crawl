/**
 * Interpreter global variables. The VM keeps them in its own memory at the addresses they have in the Ishar 1
 * executable (hunks laid end to end from 0), so a harness run of the original and the port can be compared byte
 * for byte. The names are ours; only the addresses come from the executable.
 */
export const G = {
  scriptTable: 0xb4f8, // long: sorted array of script pointers
  scriptPtr500: 0xb500, // long: next free byte of script data
  memStart: 0xb4fc, // long
  memEnd: 0xb4c6, // long
  memBase: 0xb4c2, // long
  maxScripts: 0xb504, scriptCount: 0xb506, // words
  scriptTableEnd: 0xb508, // long
  atent: 0xb50c, atentEnd: 0xb510, vramPtr: 0xb514, // longs
  maxEnt: 0xb518, entCount: 0xb51a, entFree: 0xb51c, // words
  spriteBase: 0xb51e, spriteEnd: 0xb522, sprites: 0xb526, // longs
  sprFree: 0xb52a, sprFirstScreen: 0xb52c, sprMouse: 0xb52e, sprCursor: 0xb530, // words
  cursorFlag: 0xb532, mouseState: 0xb533, mouseBusy: 0xb534, mouseLock: 0xb535,
  mouseKey: 0xb536, mouseKeyTimer: 0xb537, mouseLast: 0xb53a, mouseSprite: 0xb53e, // long
  machine: 0xb542, dirtyPal: 0xb543, mainVram: 0xb544, // long
  oldX: 0xb548, oldY: 0xb54a, oldZ: 0xb54c,
  putX: 0xb550, putY: 0xb552, putZ: 0xb554, picX: 0xb556, picY: 0xb558, picZ: 0xb55a, numElem: 0xb55c,
  wantSleepRedraw: 0xb55e, inVbl: 0xb560, firstDraw: 0xb561, needVsync: 0xb562,
  putInvert: 0xb564, putComposite: 0xb565, putLoop: 0xb566, putMain: 0xb567,
  firstScreen: 0xb568, // word: offset in main vram of the first screen
  moved: 0xb56a, inCoroutine: 0xb56b,
  rect: 0xb56c, // x1,y1,x2,y2 words
  rectWords: 0xb574, rectDst: 0xb576,
  bbox: 0xb57a, // x1,y1,x2,y2 words
  clip: 0xb588, // x1,y1,x2,y2 words
  overlap: 0xb590, switching: 0xb591, drawFlag593: 0xb593, dirtyListPtr: 0xb594,
  rndSeed: 0xb59a, // word
  textMode: 0xb4e0, // byte
  cursorX: 0xb4ca, cursorY: 0xb4cc, ink: 0xb4ce, paper: 0xb4cf, plotMode: 0xb4d0, b4d1: 0xb4d1,
  fontBase: 0xb4d2, fontW: 0xb4d4, fontH: 0xb4d6, fontCount: 0xb4d8, fontFirst: 0xb4da,
  noOsInput: 0xb673, errMode: 0xb674, b675: 0xb675,
  b4dd: 0xb4dd, b4df: 0xb4df, unpackType: 0xb4e4, unpackStep: 0xb4e2, b4e5: 0xb4e5, clearSaved: 0xb4e5,
  screenRect: 0xb4e6,
  errPath: 0xb4ee,
  strA: 0xb5aa, strB: 0xb5ae, strC: 0xb5b2, // longs: string register pointers
  switchPc: 0xb5a4, entryD4: 0xb5a8,
  newSprPtr: 0xb5b6, newSprXY: 0xb5ba, newSprZ: 0xb5be, newSprInvert: 0xb5c0,
  refX: 0xb5c2, refY: 0xb5c4, refZ: 0xb5c6, formId: 0xb5c8, formMask: 0xb5ca, isView: 0xb5cc,
  maxDist: 0xb5ce, viewDot: 0xb5d2, hitFlags: 0xb5d4, resultPtr: 0xb5d6, wantedScript: 0xb5da,
  formBase: 0xb5dc, box: 0xb5e0, // x1,y1,z1,x2,y2,z2
  callEntity: 0xb5ec, frameTicks: 0xb5ee, tickCount: 0xb5ef,
  palBusy: 0xb5f0, palSpeed: 0xb5f1, palPeriod: 0xb5f2, palCountdown: 0xb5f3, palStep: 0xb5f4, fileMode: 0xb5f6,
  snd: { id: 0xb602, kind: 0xb603, len: 0xb604, freq: 0xb606, delta: 0xb608, vol: 0xb60a, volDelta: 0xb60c, owner: 0xb60e },
  music: { on: 0xb610, tempo: 0xb611, vol: 0xb614, target: 0xb616, ptr: 0xb61e, attack: 0xb622, hold: 0xb626, release: 0xb624, up: 0xb628, down: 0xb62a },
  quality: 0xb63e, soundOff: 0xb640, soundPrio: 0xb641, sndSize: 0xb644, sndRate: 0xb643, sndPtr: 0xb646, sndBytes: 0xb64a,
  palBank: 0xb654, palBankDirty: 0xb655, palCurPtr: 0xb656, palTargetPtr: 0xb65a,
  scrollA: 0xb6a6,
  back: { mode: 0xb674, a: 0xb682, b: 0xb684, c: 0xb686, d: 0xb688, e: 0xb68a },
  saveRects: { a: 0xb68e, b: 0xb692, c: 0xb696, d: 0xb69a, e: 0xb69c, f: 0xb6a0, g: 0xb6a4 },
  screenA: 0x364c, screenB: 0x3650, screenPitch: 0x3654,
  // buffers
  palCur: 0x3cfe, palTarget: 0x40fe, linePal: 0x3c76,
  dirtyList: 0xf48c, dirtyListEnd: 0xf70c, results: 0xf28c, dists: 0xee8c, evalStack: 0xee48, io: 0xee8c,
  channels: 0xf70c, str1: 0xf74c, str2: 0xf84c, str3: 0xf94c,
  mouseParams: 0x897e, stars: 0x852a,
  dirTableDefault: 0x9176,
  joyKeys: 0x38ac, // path prefix bytes
  savePath: 0x38ae,
} as const;

/** first byte past the interpreter's own image; the script heap starts here */
export const HEAP_BASE = 0x20000;
