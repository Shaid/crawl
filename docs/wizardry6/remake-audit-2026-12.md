# Wizardry 6 remake: play audit (2026-12-14)

Headless Chromium over the shell (`/tools/remake/index.html?launch=wizardry6`, dev server), after passes 8-9 (creation, equipment).
State hook for checks: `window.__w6Shell` (`state()`, `view()`, `command`; view only, commands go through the shell), added in
`tools/wizardry6/remake/view-factory.ts` like MM1's `__mm1Shell`. Screenshots went to gitignored `build/w6-audit-1214/` only.

## What was played

- New game -> the roster screen (text HUD). Three characters made with the keys only (name, race, gender, class gate, the bonus pool
  spent on attributes, karma, portrait, skill points, spells for a caster, the save question); each joined the roster, then the party.
- B begins: the party enters at the game's start square (level 12), the walker's 3D view draws it; a step into the wall ahead is refused
  ("the way is barred"), turns and steps work.
- M (debug wandering fight): the encounter is picked by the verified pick for the region, Space plays verified rounds; the new
  level-1 party was killed in the first round by the monsters' breath, and the game-over path ran.
- No console errors or page errors in any run.

## Findings

1. **The picture is only the 3D view** (`w6-remake-view`, `w6-remake-screen`): the 176x112 viewport from the walker renderer, centred in an
   otherwise empty frame. The game's own play screen (frame, party panel with portraits and bars, message window, command icons),
   monsters in the view, the combat picture and the roster / creation screens are not drawn; everything else is the text HUD.
2. **The keyboard is a shell policy** (`keys.ts`): the game's screens are mouse menus and icons; the remake's keys are its own until those
   screens are ported (game-rules 13.1).
3. A debug encounter (M) at the start can wipe a fresh level-1 party in one round of breath: the pick and the round are the game's
   verified rules, and M is debug only (it ignores the wandering roll); noted, not a bug. A real wandering roll (0.5 percent a step) and
   camp interruptions are the normal path.
4. Creation by keys works but is slow to drive (one key per skill point); the game's own screen is a mouse screen.

## Next round (plan)

- `w6-remake-screen`: the game's play screen drawn by ported routines checked against the Bane code under Unicorn (the oracle already
  renders the viewport, `oracle.py frames`): the screen frame and party panel first, then the message window, then monsters in the view and
  the combat picture, then the roster and creation screens; mouse regions from the same routines.
- Then the stubbed entity kinds (messages, NPC talk, shops: `w6-stubbed-entity-kinds`, `w6-remake-entities`).

## Browser check after pass 11 (2026-12-14)

Headless Chromium over the shell (`?launch=wizardry6&w6start=stub`, one run): the top strip is drawn above the view from the user's `mazedata.ega` and changes when an effect word is set; walking into a wall shows the bump line on the row-18 divider and the divider comes back after the pause; a message shown through the box (`window.__w6Shell.showBox(id)`) covers rows 19-23, goes to its next page on a click and on Return, and after the last page the screen is the one before it. No console errors. Screenshots in gitignored `build/w6-screen2/` only. Not checked in the browser: that movement keys are held under a box (the run pressed W facing a wall; the surface takes every key while a box is up, code), an entity's own box (no such square was walked to), sounds (not played).
