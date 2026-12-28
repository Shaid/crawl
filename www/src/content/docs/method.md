---
title: How we check
description: How this site decides that a rule or a drawing routine is right - running the original code in an emulator beside our own, on made-up data, with tests that are able to fail.
---

Many pages here say that something is *equal to the game's code*. This page says
what that means, and what it does not.

## The idea

A game's rules are routines in a program. To find out what a routine does, we

1. read it in the disassembly,
2. write our own version in TypeScript,
3. run the **original routine**, alone, in an emulator of its processor,
4. give both the same input, usually thousands of made-up cases,
5. compare everything they return and every byte they change.

If one byte differs in one case, our version is wrong, or our reading of the
input is. Both happen all the time.

For pictures it works the same way. Both sides draw the same scene, and the
pictures are compared pixel by pixel, or the lists of drawing calls are compared
one by one.

## A test must be able to fail

A comparison that always passes proves nothing. So each one has a control: the
same test with something spoiled on purpose, such as a view turned by a quarter
or one number changed. The control has to fail.

## The words we use

| We say | We mean |
|---|---|
| **Equal to the game's code** | Compared as above, with no difference |
| **Confirmed** | Follows from the files alone. For example, all records fill a file to the last byte |
| **Read from the code** | We read the routine and did not run it. Usually right, sometimes not |
| **Guess** | Fits what we see; no proof |
| **Open** | We do not know |

## What it does not prove

- **It is not a comparison with the running game.** Each routine is checked by
  itself. The order they run in, the speed and the look of the whole are usually
  only read from the code. Unless a page says otherwise, nobody has put our
  version beside the real game.
- **The emulated machine is partly our own work.** Where a routine uses the
  Amiga's blitter or a sound chip, we compare through a model of that chip, and
  the model can be wrong too.
- **Both sides can share a fault.** In [Lands of Lore](/landsoflore/) a file
  reader of ours started two bytes too early. Both sides of the test were fed
  from it, and every comparison passed, with wrong pictures.
- **A routine can be right and never called.** If our version of the game forgets
  to call it, the test does not notice. Playing does.

## Corrections stay visible

When a page here turns out to be wrong, we correct it and say so on the page. Some
of the best finds began as a wrong guess that drew a convincing picture.

## What we keep out

- No game files. All tools read the user's own copy.
- No answers to copy protection, riddles or passwords, and no solutions to
  levels.
- The rules and the browser versions are our own code, not taken from other
  projects' engines. Where an outside source helped, the page names it.

Next: [all games and their state](/status/), or the
[browser versions](/remakes/).
