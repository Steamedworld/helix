# Wave XI-A and XI-B: Synthetic Cultural Bridge Foundation

Status: built and qualified on synthetic data in the cloud. Stopped for owner review. Production: **NO_GO**.
Branch `integration/helix-cultural-bridge`, cut from the qualified Wave IX revision `b60eee39`. Not pushed: the first remote push needs owner authorization.

| | Revision | Qualification |
|---|---|---|
| XI-A (package import) | `b7255a66` | 52/52 gates (50 original + 2 cultural). `native_android_build` failed once on a Maven Central HTTP 429, then passed when re-run alone at the same revision. |
| XI-B (identity mapping) | `cf7c7fc9` (**candidate**) | See section 10. |

Everything here uses Helix-authored synthetic packages signed with disposable keys, plus a separately obtained, hash-pinned copy of the frozen Aravien fixtures kept outside this repository. Nothing used real cultural data, a real Home, production keys, a live Aravien endpoint, a model, or the network at import time.

## 1. Architecture

```
inbox folder on the Home ──► verify (independent contract implementation) ──► stage bytes under preview fingerprint
                                                                                 │  (Wave IX preview → approve → execute)
                                                                                 ▼
                     retained generation dir ◄── atomic activation ──► cultural_bridge.state (durable cumulative ledger)
                                                                                 │
                                    ledger anchor (outside every backup) ◄───────┘
                                                                                 │
          availability: AVAILABLE | EXPIRED | RECONCILIATION_REQUIRED | PROFILE_REFUSED | DISABLED   (withholds culture only)
                                                                                 │
             cultural view (ledger + rights policy applied) ──► identity mapping (admin decisions, cultural_mappings)
                                                                                 │
                   member reads (/cultural/works, /cultural/items) and constellation.culturalEdges, in the member's Scope
```

* **Contract** (`packages/backend/src/services/cultural/contract/`) is an independent implementation of `aravien.cultural-package` v1, written from the frozen specification. It covers the following and has no runtime dependency on Studio:
  * bounded strict JSON and canonical serialization
  * Ed25519 verification against a pinned trust root
  * exact file set and a strict ustar reader
  * rights, provenance and identity checks, in the specified order
  * consumer state: replay, downgrade, equivocation, chain, cumulative ledger, reinstatement acknowledgement, rollback
  * recovery anchor
* **Bridge** (`bridge.ts`, `store.ts`, `profile.ts`) is off by default and imports from the local inbox only. No route accepts an upload or a URL. Its responsibilities:
  * The preview stages the exact bytes under a fingerprint covering the manifest, file digests, state and trust root. Execution re-verifies the staged bytes and refuses a changed fingerprint.
  * Activation writes the retained generation, then commits state, the generation row and the event in one transaction, then advances the anchor.
  * Fault hooks prove that an interruption at each step is safe.
* **Profiles.** Development packages are accepted only with `HELIX_CULTURAL_PROFILE=development-qualification`, and never when `NODE_ENV=production`. A production process refuses development trust roots (`TRUST_ROOT_INVALID`) and development packages (`PROFILE_NOT_ALLOWED`). If development content was pinned earlier, a production process withholds it as `PROFILE_REFUSED`. Production cultural packages are refused (`PRODUCTION_NOT_ADMITTED`): none are admitted.
* **Data classes** (Wave IX registry):
  * `cultural.state`: authoritative, kept in the database backup.
  * `cultural.mappings`: authoritative, kept in the database backup.
  * `cultural.anchor`: authoritative and **outside_backup**. This is a new backup mode, so the backup manifest reports the anchor as deliberately excluded.
  * `cultural.packages`: derived and re-importable.
* **Control.** The "Cultural Bridge" section shows:
  * enabled state and profile
  * availability, with the reason and what to do
  * active and newest-seen generation, and verification
  * last import and expiration
  * revocations and reinstatements awaiting acknowledgement
  * trust-root keys and fingerprints, and any pending rotation proposal
  * retained generations, with an integrity flag
  * inbox entries and recent failures
  * identity links and proposals

  Each change opens the Wave IX dialog. The actions are `cultural.set_enabled`, `pin_trust_root`, `import_package`, `acknowledge_reinstatement`, `approve_key_rotation`, `rollback`, `confirm_mapping`, `reject_mapping` and `remove_mapping`. None is schedulable.
* **Identity mapping** (`mapping.ts`, `member.ts`) keeps a canonical work separate from Helix items, editions and copies:
  * Titles, original and alternate titles, and year only *propose* candidates. Family is checked (a movie maps to a film work, a show to a series), edition tags and articles are folded, and the year must be within ±1.
  * Several candidates, an `AMBIGUOUS` identifier, an unknown or differing year, or a short-title-only match routes the proposal to review.
  * **Nothing is ever confirmed automatically.** Helix's own provider ids (TMDb, TVDB) are not read. No namespace is approved.
* **Availability** is resolved per request inside the member's current Scope, with no shared cache. Public cultural knowledge (`work`, `attribution`, `source`) is a separate object from private availability (`availability.items`).
* **culturalEdges** is an optional additive field on the constellation response. It appears only between nodes the member can already see. It never enters `edges` or their scores, and it is absent while the Bridge is off or withheld. Playback equivalence (`unify.ts`) is untouched.

## 2. Contract provenance

| | Value |
|---|---|
| Authority | Steamedworld/aravien-studio, branch `feature/cultural-package-v1` |
| Frozen contract revision | `50428f003189d5c108f255f2c0b3707bc363424e` |
| Governance checkpoint | `8807944c093d92366b578ec835104a4fc0c56cab` |
| Contract diff 50428f0..8807944 (cultural-package, publication, spec, schema) | empty |
| Spec / schema / reference verifier tree digest | match the handoff (recorded in `services/cultural/provenance.ts`) |

Licence finding: aravien-studio has no licence file and Helix is public AGPL-3.0-or-later, so the reference verifier and fixtures are not redistributable here. Owner decision of 2026-12-13 19:43Z: keep Aravien material outside Helix and implement the verifier independently. No Aravien source, fixture, trust root or identifier is committed. The Layer 2 test reads the frozen fixtures through `HELIX_CULTURAL_FIXTURES_DIR` at run time.

## 3. Fixture verification record

* All 12 handoff fixture hashes matched at 50428f0. `sha256sum -c` passed on both checksum files (471 and 158 lines), and the fixture bundle hash matched.
* The local copy is a `git archive` of 50428f0, kept outside the Helix tree (`/qualification/external/` is gitignored for future use). The pinned hashes are re-verified before every conformance run.
* **Count discrepancy, reported and not changed:** `expected.json` lists **32 original + 10 extension** negative cases plus 1 positive. The handoff says 33 + 9. The 33rd entry in the original folder is `expected.json` itself.
* Studio fixtures are dated 2027-01, so the conformance run injects the clock `now = 2027-02-01`.

## 4. Import and recovery qualification

* **Layer 1 (self-contained).** `culturalContract.test.ts` has 66 tests and `culturalBridge.test.ts` has 29. They cover:
  * canonical form and strict parsing
  * signature, tampering, forged and unknown keys; retired, revoked and fingerprint-mismatch keys
  * rights classes, provenance and attribution
  * identity rules (`tmdb` refused, title-year basis refused, conflicts)
  * transport: traversal, symlink, hard link, device, ustar prefix, duplicate, trailing data
  * caps and version gates
  * replay, downgrade, equivocation, chain mismatch, skipped generations, ledger regression
  * expiry, rotation proposal and approval, acknowledgement, rollback without resurrection
  * older-backup restore (RECONCILIATION_REQUIRED, then reconciled by a newer import without resurrection)
  * anchor loss (never recreated at start-up), an unreadable anchor set aside, ledger divergence
  * interruption after the generation files and after the state commit (reconciled at start-up)
  * production profile, admin-only routes
  * no network or process spawning: runtime spies plus a static import allow-list
  * Bridge-off equivalence of ordinary API responses
* **Layer 2 (interoperability).** `culturalConformance.test.ts` ran 7 of 7 against the frozen fixtures:
  * all 32 + 10 negatives with the exact first error code
  * the extension positive case
  * all five generations, the consumer sequences and the recovery sequences
  * acknowledgement
  * production refusal of g1 to g5

  Without the external copy the gate reports `NOT_RUN`, never `PASS`. Layer 1 alone is not cross-product conformance.
* **Reference oracle.** The frozen Aravien reference verifier ran separately and read-only, outside the repository (`/mnt/project-files/wave-xi/oracle/`). Both implementations received the same 59 Helix-authored cases: 53 package and sequence cases and 6 archive cases. **There were 0 discrepancies.** The reference verifier is not a Helix dependency.

## 5. Identity gold-set results

The frozen file is `packages/backend/tests/fixtures/cultural/identity-gold.v1.json` (sha256 `2de0777f…796129`, asserted by the test). It has 25 synthetic cases:

* original versus remake, with and without a year
* original-language and translated titles, an original-title field, edition tags, upper-case copies
* year off by one, and a duplicate record before and after a publisher merge
* film versus series twins, ambiguous identifiers, a short title only
* adaptation versus novel, near-year twins
* episode and album never map, an unknown title, a suppressed remake

| Rule | Result |
|---|---|
| False confirmations | **0** |
| Title-only confirmations | **0** |
| Ambiguous cases not routed to review | **0** |
| Candidate sets exact | 25/25 |
| Family (film/series) violations | 0 |

The outcomes were 10 candidate, 9 needs_review, 4 no_candidate and 2 unmappable. The engine has no "confirmed" outcome at all; only an administrator's approved action creates a link.

## 6. Permission isolation results

`culturalIdentity.test.ts` (14 tests) runs on a synthetic Home with a shared library, a private library and two members.

* Availability lists only the member's own copies. Public `work` data is identical for both members.
* Responses contain no hidden library id, root path, library name, other member id, `path` or token.
* **Delete-hidden oracle.** Alice's work, salt and constellation responses are byte-identical in three cases: with the hidden copy linked, with its link removed, and with the copy deleted. A work linked only to a hidden copy answers exactly as an unlinked one.
* An item the member cannot see answers like a missing one.
* **Multi-member isolation.** Three rounds of concurrent, interleaved requests from both members return exactly each member's solo answers.
* **No permission expansion.** A link does not change access to the hidden copy (media and playback are refused as before). Copy unification output is identical before and after the links.
* **Revocation and redirect awareness.**
  * A link to a merged work follows the redirect (`redirectedFrom`).
  * A suppressed work's link stays recorded but `withheld`, and its works route, items route and culturalEdges disappear.
  * Linking to a redirected or revoked work is refused.
  * A lost anchor hides every cultural answer while the constellation still works.
* **Bridge-off equivalence.**
  * While off, cultural routes return the same 404 as an unknown id.
  * The constellation response equals the pre-Bridge response except for the added `culturalEdges` field.
  * Turning the Bridge off restores the pre-Bridge answers exactly, and the links are kept.
* **Client compatibility.**
  * Web shows unknown relation or provenance as "UNRECOGNISED" instead of crashing (previously an unknown provenance threw).
  * Android maps unknown provenance to `Unknown`; it previously relabelled it as `Inferred`, which overstated it.
  * The Android DTO tests decode a response carrying `culturalEdges` and unknown values.

## 7. Helix Control review evidence

`tests/browser/adminVisualReview.ts` now seeds a synthetic Bridge with two generations, a pending reinstatement, a pending key rotation in the inbox and unreviewed proposals. It captures 26 screens: the 24 Wave IX screens, the Cultural Bridge at desktop and phone, and the same section in a production process. The result was **0 serious or critical axe findings and 0 page errors**. Screens are in `/mnt/project-files/wave-xi/visual/`.

The review found one defect, now fixed: a production process showed development content as `RECONCILIATION_REQUIRED`, with the misleading reason "stored active content does not match the state". It now reports `PROFILE_REFUSED`, says why, and says what to do.

## 8. Security review (bounded)

Reviewed: the trust boundary (package bytes, inbox names, trust roots), admin actions, member routes and client tolerance.

* **Untrusted input.**
  * Package bytes are read only from the inbox, by a name matching `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`.
  * Symlinks, devices, links, traversal and ustar prefixes are refused, and sizes are capped before parsing.
  * Parsing is fatal UTF-8 plus a bounded strict JSON parser: no `__proto__`, null or floats, with depth and length caps.
  * URLs are classified but never fetched. A static test forbids network, process, worker and dynamic-code modules in the cultural code.
* **Trust.**
  * There is no trust on first use. Pinning is a typed-fingerprint, irreversible action.
  * Key rotation is a proposal until the administrator types the matching fingerprint.
  * Development roots are refused in production processes.
* **State integrity.**
  * Every state write is guarded against concurrent change. The anchor never moves backwards.
  * Start-up never recreates a missing anchor, so restoring an older Home cannot launder away revocations.
  * Retained generations are re-verified when loaded.
* **Disclosure.**
  * Admin status carries no filesystem paths or key material beyond public fingerprints.
  * Member responses contain only public package data and the member's own cards.
* **Residual items, disclosed and not changed:**
  * Verified generations are memoised per process, keyed by file size, mtime and inode. An attacker who already controls the data directory could swap equal-size bytes and reset mtimes, and the change would go unnoticed until restart. Such an attacker already controls the Home.
  * Availability filtering queries all linked items and then filters. Response time therefore varies slightly with the number of hidden links; no content or count is returned.
  * A link confirmed just as its work is revoked is stored but inert. The approval fingerprint covers the work record, not the generation.
  * Approval of a pinned trust root still relies on the administrator comparing fingerprints out of band.

No defects requiring further change were found beyond the status fix in section 7.

## 9. Pre-existing issue fixed

`adminFederation.test.ts` used a fixed clock of 2026-12-12. Once the wall clock passed that date, the Home's own sessions looked future-dated and one test failed at the `b60eee39` baseline as well. The test clock is now 2030-01-01. This is a test-only change.

## 10. Release qualification

The release check now has 54 gates: the 50 original gates, plus:

* `cultural_self_qualification`
* `cultural_contract_conformance` (NOT_RUN without the external fixtures)
* `cultural_identity_isolation`
* `cultural_client_tolerance`

**XI-B result at `cf7c7fc9`: RELEASE CHECK PASS, 54/54.** That includes all Android gates, browser 30/30, the admin Control browser review, and Layer 2 conformance run against the external fixture copy. The log excerpt is in `/mnt/project-files/wave-xi/evidence/xi-b-gates-cf7c7fc9.txt`. Commits after `cf7c7fc9` change documentation only.

Cloud environment notes (environment setup, not repository changes):

* The Android SDK (platform 35, build-tools 35.0.0) was installed from dl.google.com into `/opt/android-sdk`.
* A Gradle init script puts a Google-hosted Maven Central mirror first, because Central returns HTTP 429.

GitNexus `detect-changes` rates both commits **CRITICAL**, by the number of execution flows touched: admin route registration, backup manifest classes, constellation route and server registration. All changes are additive. Every affected suite passed.

## 11. Recovery bundle

A git bundle of `b60eee39..cf7c7fc9` (with the full history needed to clone) and its sha256 are in `/mnt/project-files/wave-xi/preservation/`. It contains no Aravien material.

## 12. Prerequisites for XI-C to XI-G (not started)

1. Owner review of this wave, and authorization to push `integration/helix-cultural-bridge`.
2. A content licence for any non-synthetic cultural data, the publisher's production key custody, and a decision on admitting a production profile. All remain NO_GO.
3. An identifier namespace approval policy. Today none is approved (no TMDb, TVDB or IMDb), so mapping stays administrator-only.
4. Member-facing presentation rules for cultural knowledge (attribution placement, freshness wording, how "unknown revocations" is explained) before any screen ships.
5. Native read support for `/cultural/*`, if phones or tablets are to show cultural context.
6. A decision on whether `culturalEdges` may ever feed recommendation or curator scores. Today it is kept apart by design.
7. Pathways (XI-C), Cultural Context, Constellations integration and Curator: separate directives.
8. Live Engine integration remains out of scope, as do account linking and shelf sync.
