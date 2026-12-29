---
title: Browser versions
description: Which of the games on this site run in our unpublished browser versions, how complete each one is, and what has not been checked.
---

The long-term goal of the project is to make these games playable in a web
browser, with our own code and the player's own game files. This page says how
far each one is.

> **There is nothing to play here.** The browser versions are not published, and
> whether they will be is undecided. They contain no game data and need the
> original files.

## How they are built

Each game has its own engine, with its own rules. A shared shell gives all of
them a window, sound, saved games and input. We do not share rules between games,
even between close relatives: the comparison of
[Might and Magic I and II](/mm1/mm1-vs-mm2/) shows why.

The rules are rewritten, not emulated. There are two kinds of exception. Some
games are mostly *scripts*, such as Ishar and Eye of the Beholder III. Their own
scripts then run on our version of the script machine. And a few squares in Might
and Magic I that ask for a typed answer run the original code, so that we never
need to know the answer.

## How far each one is

"Aids" means that a test program had help, for example refilled health.

| Game | What works | Played through? |
|---|---|---|
| [Black Crypt](/blackcrypt/) | Everything from the intro to the ending | Not from start to end |
| [Wizardry 6](/wizardry6/) | Everything we know of, on the game's own screens | A test program reached 5 of the levels |
| [Might and Magic I](/mm1/) | Main menu, towns, events, battles, sound | Not tried |
| [Might and Magic II](/mm2/) | Title, towns, events, battles, sound | Not tried |
| [Might and Magic III](/mm3/) | Title, towns, outdoors, battles, sound, ending | Every link in the story works, with aids |
| [Eye of the Beholder](/eotb/) | Exploring, fights, spells, camp, sound | As far as level 7, with aids |
| [Eye of the Beholder II](/eotb2/) | The same, with scenes | All links between levels work; not in one game |
| [Eye of the Beholder III](/eotb3/) | The game's own scripts run; music, party maker | First level only |
| [Lands of Lore](/landsoflore/) | Exploring, fights, magic, scenes, speech | As far as level 7, with aids |
| [Ishar](/ishar/) | The game's own scripts run; sound, saving | No |
| [Gateway to the Savage Frontier](/goldbox/) | Towns, wilderness, fights, spells to level 3, sound | Not from start to end |
| [Treasures of the Savage Frontier](/goldbox/) | Walking, scripts, saved party | No: fights are missing |
| [Abandoned Places 2](/abandonedplaces2/) | Making a party, dungeons, monsters, hand fights | No: spells and shooting are missing |
| [Dungeon Master: Theron's Quest](/theronsquest/) | Exploring, doors, switches, objects | No: champions and fights are missing |

The other titles have **viewers**: one can walk through their dungeons, but there
is no game in them.

## What has not been checked

None of these versions has been compared with the original game running beside it.
What we have compared are the routines inside: see [how we check](/method/).
Speed is the weakest point. How long a step or a monster's turn takes is often
read from the code, and sometimes guessed.
