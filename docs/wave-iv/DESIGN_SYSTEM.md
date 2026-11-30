# Helix native design system

Source of truth in code: `clients/android/core-design` (`HelixTokens.kt`, verified by `HelixTokensTest`). Values are sRGB conversions of the web tokens in `packages/frontend/src/styles/global.css`.

## Identity
Warm near-black surfaces, one amber accent, serif display type over a clean sans UI face. It must read as Helix, not as a stock Material template: no default Material purple, no default tonal palette, custom focus treatment, custom artwork treatment.

## Colour
| Token | Value | Use |
|---|---|---|
| Bg0–Bg4 | `#0F0D0B` … `#37322E` | app background → raised surfaces |
| Accent / AccentInk | `#E8BC78` / `#0E0A08` | primary actions, focus, selection; text on accent |
| Ink1–Ink4 | `#F5F1EC` … `#908B86` | primary → quietest text (all ≥ 4.5:1 on Bg0–Bg3, tested) |
| Ok / Warn / Bad / Cool | green / orange / red / cyan | status; never colour alone, always with text or icon |

## Type
Display: Instrument Serif (fallback: platform serif). UI: Geist (fallback: platform sans). Scales per form factor: phone body 15 sp, tablet 16 sp, television 22 sp with a 16 sp floor.

## Spacing, shape, motion
4-pt rhythm (4…72 dp), radii 6/10/14/20 dp, motion 120/220/420 ms; television focus transitions 100 ms and no decorative animation on low-power chips.

## Artwork
Posters 2:3, backdrops 16:9, neutral `Bg3` placeholder while loading, 72 % scrim under overlaid text. A failed image keeps its placeholder and title; the layout never jumps.

## Navigation
Phone: bottom bar (Home, Library, Search, You). Tablet: navigation rail (compact → rail → expanded drawer by window size class). Television: left rail with a single focus column, content rows to the right. Same destinations everywhere.

## Player controls
Large, thumb-reachable on phone; keyboard/mouse on tablet; D-pad-first on television (select = play/pause, left/right = seek, up = tracks). Controls auto-hide, always reachable, never trap focus. Errors say what happened and offer Retry / Choose another copy.

## States
- Loading: skeleton shapes in `Bg2`, no spinners on lists.
- Empty: a sentence about what will appear here and one action.
- Error: human text, no codes or URLs, one retry action; connection and session errors have distinct wording.
- Focus: 3 dp accent ring plus 1.06 scale on television (never colour alone), 48 dp minimum touch targets (56 dp on television).

## Accessibility conventions
Every interactive element has a role and label; images that carry meaning have descriptions, decorative ones none; text scales with system font size; reduced-motion honoured; television text never below 16 sp; overscan-safe 5 % margins.
