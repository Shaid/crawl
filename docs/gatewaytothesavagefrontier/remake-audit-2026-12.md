# Gateway to the Savage Frontier remake: play audit (2026-12-26)

A pass through the shell in a headless browser with ordinary keys and buttons.
The keys to press were chosen by a script that tried them first on a copy of
the game; nothing was put into the game. Not compared with the running game.

## What was played

New game with a party of one made by hand (create, add, set out); a dungeon
fight lost with it; a new game with the saved party: shop (bought), temple
(asked for a cure), training hall (asked who pays), vault (store, take), a
dungeon fight won, a companion's offer, camp (memorise, rest a day), save,
page reload, load, the outdoor map, an outdoor fight lost. No page errors.

Not reached in this pass: a treasure page after a fight (tried earlier from
prepared saves), a level gained at training (nobody had the money), casting,
item use, the ending.

## Found and fixed (ours)

| What a player met | Change |
|---|---|
| A lost game looked like any other screen and took no key | The bar says the game is over and names New game and Load |
| Menus too long for the bar were cut after a few rows ("who pays" with a full party, goods, party menu) | Choices are packed several to a row, each clickable |
| "Press Return" took a row of the text window, pushing text out | It stands on the empty bar |
| A long note on a creation or camp page was cut at the edge | Notes wrap to two rows; the page's lines stop above them |
| A spell list longer than the line lost its "free" count | Narrower spacing |
| Camp pages for someone with nothing to choose were empty | They say so |
| Escape did nothing in shops, temple, vault and member lists | Escape takes Exit, Back, Nobody, No or Done; a script's own menus have no such key |

Also from this round: after a treasure with no fight the remake now clears the
fight's words as the game does, and keeps only the first bit of the search word
after any encounter without monsters (data-structure 17, code grade).

## Left as is

- Older text stays in the window across a camp or a menu.
- A long menu under a long script text still scrolls the oldest lines away
  (the vault's greeting, the party menu).
- In the aim menu the second of two choices with the same first letter is taken
  with Return, not its letter.
- A companion's offer and a party menu can follow straight on, with no pause
  between.

## What still separates this from a complete game

Roughly in the order a player would meet them.

1. Nothing is compared with the running game: text paging, encounter pictures,
   when pictures clear, sound, the view's pixels.
2. Our own pages stand in for the game's in shops, temple, camp, character,
   company and the fight's side panel: the rules are the game's, the look and
   wording are not.
3. Random numbers are our own.
4. Fights have no View or Speed command, and cloud drawing is rough.
5. Casting time, and some effects no monster carries, do nothing.
6. Rarer paths: selling a marked scroll, an item's own magic on readying, one
   item spell.
7. The figure editor offers head and body only; rename asks for a typed name.
