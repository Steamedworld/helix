# Cinema OS — bundled assets and licences

| Asset | Source | Licence | Where |
|---|---|---|---|
| Hanken Grotesk 300–700 (latin) | `@fontsource/hanken-grotesk` | SIL OFL 1.1 | bundled by Vite, no CDN |
| Geist Mono 400/500 (latin) | `@fontsource/geist-mono` | SIL OFL 1.1 | bundled by Vite, no CDN |
| Icons | `@phosphor-icons/react` (named imports, tree-shaken) | MIT | bundled |
| Demonstration artwork | Design handoff `art/` (16 fictional titles) | Owner-supplied, provisional for titles 06–16 (baked lettering) | `packages/frontend/src/cinema/demo/art/` — imported by the demo adapter only, so it is absent from builds without `VITE_CINEMA_DEMO=1` |

OFL permits bundling and redistribution with the application provided the licence text travels with the font files
(`node_modules/@fontsource/*/LICENSE`). The production build must ship those licence files before release
(tracked as an open item for the integration phase).

Demonstration artwork must not be redistributed (see `ARTWORK_PROVENANCE_VIII.md`).
