# Design

A dragonfly's wing is the one picture of this launcher, and the only thing in it that has colours.

## Rules

- **Colour comes from the wing.** The interface is ink, bone and the steps between them. `--call` (coral) marks what waits for the player: an update, an error, the progress of a download, a reset to confirm. Nothing else gets a colour.
- **Depth is flat.** Four surfaces (`--ink`, `--one`, `--two`, `--three`) and hairlines. No glass, no gradients, no glow. Only the open list has a shadow, because it lies over other things.
- **One typeface, Mona Sans, on all its axes.** Width carries meaning: the page one is on and the button under the pointer open up like a wing (88% to 122%). Titles are wide and tight, running text is normal.
- **Settings are rows.** Name on the left, control on the right, a line between them. What an option does stands in the column beside the list, so that the list stays quiet.
- **A dot means changed.** Bone fill is a choice of the player's, grey fill is "Automatic". Every row says what its default is.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--ink` | `#091315` | Ground |
| `--one`, `--two`, `--three` | `#0f1d20`, `#16282b`, `#1f3539` | Hover, controls, pressed controls |
| `--line` | `#1c3034` | Hairlines |
| `--bone` | `#ecf1e8` | Text, chosen values, the Play button |
| `--soft`, `--faint` | `#a9bab7`, `#7a8f8c` | Secondary text, labels |
| `--call` | `#ff8a66` | What waits for the player |

Radii are 6, 8 and 10 px, 8 for controls. Space goes in steps of 4 px. Text is 14 px, never below 12.

## Motion

- `--ease` for everything that moves, 0.2 to 0.5 s. Rows enter one after the other, 16 ms apart.
- The marker of a choice slides from the old value to the new one.
- The wing follows the pointer with its light, at 30 pictures a second. On Play it takes off with a few calm strokes, one a second at most, and then glides for as long as the game loads. Nothing in the launcher flickers or flashes. It rests on every other page, without focus and while the game runs.
- "Motion: Off" on the System page and Windows' own setting for less motion stop all of it.
