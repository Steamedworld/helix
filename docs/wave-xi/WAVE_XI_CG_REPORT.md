# Wave XI-C to XI-G: Cultural Bridge member experiences and integrated qualification

Branch `integration/helix-cultural-bridge`. Directive: owner consolidation and closeout, 2026-12-17 14:51Z, part D
("Accept XI-A and XI-B for synthetic development interoperability. Continue XI-C through XI-G on the isolated cultural
bridge branch."). Synthetic data only. Production remains NO_GO. Real cultural content and production publication stay
disabled. Nothing here is a convergence candidate: separate-branch qualification does not qualify the combined Wave X plus
Wave XI candidate (directive part E).

| Item | Value |
| --- | --- |
| Base (XI-A/B accepted) | `5970e30b` (source `cf7c7fc9`, 54/54) |
| XI-C..F server and web | `faef410e` |
| XI-C..F Android phone/tablet | `b7853551` |
| XI-G gates, threat model, rights audit, member browser review | `43a12ce7` (qualified source) |
| Release check at `43a12ce7` | **58/58 PASS**, 0 NOT_RUN, first run |
| Contract authority | aravien-studio `50428f0` (frozen; not modified) |

## 1. What was built

All routes answer exactly like an unknown id (404) while the Bridge is off or culture is withheld. Text is what the
verified package publishes after the revocation ledger and rights policy. Helix generates, translates and scores none of it.

* **XI-C Pathways.** `GET /cultural/pathways`, `GET /cultural/pathways/:id`. Each work stop has one of three states computed
  per request in the member's own Scope: In your Home, Can't tell right now (a visible copy may be this work but no
  administrator confirmed it), Not in your libraries. "Watch next stop" uses the member's own watch state. "Save as a
  programme" creates an ordinary private collection of the member's own titles with no reference back to the pathway.
  Web, phone and tablet.
* **XI-D Cultural context and the published layer.** `GET /cultural/items/:itemId/context` (title, alternate titles with the
  member's language first, entities, claims labelled factual or interpretive with sources, Appears in, Linked by Helix) and
  `GET /cultural/entities/:id`. Constellations gain `culturalNodes`: public works outside the member's libraries, connected by
  a published relationship to a title already on the map, with no Helix card, poster, id or action. The layer is a separate
  toggle, off by default.
* **XI-E Curator.** Picks already made gain optional `published` lines and `publishedBy`. They never change which titles are
  picked or their order. "Because you like…" uses viewing history only when Curator consent is on. The member's own switch
  (`GET/PUT /cultural/preferences`, default on, new table `cultural_member_settings`, migration 0040) removes them.
* **XI-F Related works elsewhere and the outbound link.** Works in other families (book, score) from the package only.
  "Open on {publisher}" uses the manifest's https `attribution.url` unchanged. It is shown to the member and opened only by
  them (web: `rel="noopener noreferrer external"`, `referrerPolicy="no-referrer"`; Android: https only, via the system
  browser). The Home never requests it.
* **Android parity.** `CulturalSource` contract (default `NoCulture`), `HelixCultural` adapter (404 is off; unknown values from
  a newer Home degrade to Not in your libraries; only ids the Home listed are resolved), screens Pathways, Pathway, entity,
  Detail cultural section, Curator published lines and switch, Constellation published group, Explore entry. All DTO
  additions are defaulted, so older and newer Homes still decode.

## 2. Qualification (XI-G)

Release check `release-check:trusted-home` at `43a12ce7` with `HELIX_CULTURAL_FIXTURES_DIR` pointing at the hash-pinned
local copy of the frozen fixtures (outside the repository): **58/58 PASS**. The 54 earlier gates plus four new ones:

| New gate | What it proves |
| --- | --- |
| `cultural_experience_isolation` | `culturalExperience.test.ts` (15): three states from own Scope, delete-hidden oracle, interleaved members, programme has no link back, labelled context, separate layer, consent-only history, no egress or spawn, suppression removes everywhere, withheld hides all, Bridge-off restores the baseline |
| `cultural_assurance_rights_audit` | `culturalAssurance.test.ts` (3): every threat-model row names a test that exists; every Helix synthetic generation uses only exportable rights classes, reserved-domain https URLs and no real identifier namespace, and carries the development notice; no Aravien fixture, trust root or corpus in the test tree |
| `cultural_native_experience_parity` | `CulturalApiTest` (6) and `HelixCulturalTest` (8): wire contract, honest off state, https-only links, Home-decided availability, older/newer Home tolerance |
| `cultural_member_browser_review` | `culturalVisualReview.ts`: 7 member screens at desktop and phone as an ordinary member, axe serious/critical, page errors, and any off-Home request fail it |

Browser qualification 30/30. Layer 2 conformance
(`cultural_contract_conformance`) ran against the frozen fixtures and passed. The Aravien reference verifier was not used.

* Visual review evidence: `/mnt/project-files/wave-xi/visual-xi-cf/` (14 PNGs and `review.json`, 0 findings).
* Threat model and test list: `docs/wave-xi/THREAT_MODEL_XI_CF.md` (19 threats, each bound to an executable test).
* Release check log: `/mnt/project-files/wave-xi/evidence/release-check-xig-43a12ce7.log`.

## 3. Rights audit of the fixture set

The audit is executable (`cultural_assurance_rights_audit`) and covers every generation of the three Helix-authored streams
(standard 5, identity 3, experience 2). Findings: rights classes used are FACTUAL and ARAVIEN_ORIGINAL (synthetic licence
label) only; every URL is https on a reserved domain (`.invalid`); no TMDb, TVDB, IMDb, Wikidata, MusicBrainz or ISBN key or
value; every manifest has profile `development-fixture` and the development notice. All works, people, eras and texts are
invented. The frozen Aravien fixtures stay outside the repository and are read only through `HELIX_CULTURAL_FIXTURES_DIR`.

## 4. Defect found during qualification

`vite.preview` sets `NODE_ENV=production` in its own process. The first member visual review therefore saw every cultural
route answer 404: the Home correctly refused development content as `PROFILE_REFUSED`. This is the production-profile
safeguard working, not a product defect. The review script now restores the environment after starting the preview server.

## 5. Decisions taken without the owner (routine engineering; disclosed for review)

1. Pathways entry is on Explore, not a Home lane.
2. Search and Ask alias matching (UX spec 3.6) is deferred.
3. The published layer is drawn on the map only between titles already on it; outside works are listed, not drawn.
4. "Open on Aravien" can use only the manifest attribution URL: the frozen contract has no per-work URL.
5. The member switch is a separate table rather than a field in `/me/preferences`, which keeps Bridge-off equivalence exact.
6. Member presentation wording (state labels, "From {publisher} · updated {date} · may be out of date", PUBLISHED labels) is
   proposed, not owner-approved (AB report prerequisite 4).
7. Published reasons are additive text only; `culturalEdges` still feed no score (AB report prerequisite 6 unchanged).

## 6. Residual risks and gaps

* "Can't tell right now" is produced only by unconfirmed proposals, not by an unreachable Trusted Home.
* `availabilityOf` runs identity proposal over title-matched visible items on each request; cost grows with library size.
* The web client loads typefaces from Google Fonts (pre-existing since Wave VII). Recorded, not changed.
* The Android screens are compiled and their adapter and wire contract are unit tested; they were not captured on a device
  or emulator in this wave (no physical device work was authorised for Wave XI).
* GitNexus `impact`: `ConstellationView` and `CuratorView` HIGH (32, name collision with the web types), `buildServer` HIGH
  (17), route registrations and several Compose screens UNKNOWN (confirmed by text search and by compiling every Android
  module). `detect-changes`: CRITICAL for `faef410e` (18 files, 47 symbols, 35 flows), high for `b7853551` (11 files, 102
  symbols, 13 flows), medium for `43a12ce7`. All changes are additive.

## 7. Suite counts at 43a12ce7

| Suite | Result |
| --- | --- |
| Backend (vitest, without the fixtures variable) | 131 files passed, 1 skipped; 2007 tests passed, 8 skipped (the Layer 2 conformance file, which needs `HELIX_CULTURAL_FIXTURES_DIR` and passed inside the gate run, and the root-only skip `adminLibrary.test.ts`) |
| Frontend (vitest) | 36 files, 213/213 |
| Browser qualification | 30/30 |
| Member cultural browser review | 14 screens, 0 findings |
| Android | every native gate passed; new cultural tests 14/14 (`CulturalApiTest` 6, `HelixCulturalTest` 8); `HelixIntelligenceTest` 23/23 |

## 8. Next (not started)

* Part E convergence: a combined Wave X plus Wave XI candidate with the union of gates re-run. Known reconciliation point:
  Wave X fixed the adminFederation clock differently from this branch's 2030 test clock.
* Owner decisions that remain open: content licence, production keys and profile, identifier namespaces, member
  presentation wording, and whether cultural data may ever feed scores.
