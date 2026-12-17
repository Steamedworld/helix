# Wave XI-C to XI-F threat model and test list

Scope: member experiences over a verified cultural package (Pathways, Cultural context, the published Constellation layer,
Curator published reasons, related works elsewhere and the outbound link), on web, phone and tablet. Synthetic data only.
Production remains NO_GO.

Assets: the member's libraries and copies, other members' copies and history, hidden libraries, paths and credentials, the
member's watch history and consent, the integrity of revocations, and the Home's local-first boundary (nothing leaves it).

Every row names an executable test. `tests/culturalAssurance.test.ts` fails if a named test no longer exists, so this list
cannot silently drift from the suite. Paths are relative to the repository root.

| Id | Threat | Mitigation | Test file | Test |
| --- | --- | --- | --- | --- |
| T1 | Availability reveals another member's copy or a hidden library | Availability is computed per request in the member's own Scope; three states, no counts | packages/backend/tests/culturalExperience.test.ts | XI-C: nothing about another member\'s copies or libraries leaks, and the delete-hidden oracle holds |
| T2 | Interleaved requests mix two members' answers | No shared per-member cache | packages/backend/tests/culturalExperience.test.ts | XI-C: interleaved requests from two members give each exactly their own answer |
| T3 | A title or year confirms identity | Import confirms nothing; only an administrator links | packages/backend/tests/culturalIdentity.test.ts | importing a package confirms nothing; review only proposes |
| T4 | A link grants access to a copy | Links are knowledge only; playback keeps its checks | packages/backend/tests/culturalIdentity.test.ts | a link grants nothing: access to the hidden copy is refused exactly as before |
| T5 | The Home fetches URLs found in a package | No network module in cultural code; egress spies | packages/backend/tests/culturalExperience.test.ts | no network traffic and no process spawning while serving any member experience |
| T6 | Package code or URLs executed on import | Static import check; package URLs never requested | packages/backend/tests/culturalBridge.test.ts | statically, the cultural code imports no network, process, worker or dynamic-code module |
| T7 | Outbound link carries Helix identifiers | Only the manifest's https attribution URL, unchanged | packages/backend/tests/culturalExperience.test.ts | XI-F: related works in other families come only from the package; the outbound link carries no Helix identifiers |
| T8 | Browser leaks the Home address to the publisher, or opens a non-https link | rel noopener noreferrer, no-referrer policy, https only | packages/frontend/src/cinema/culturalExperience.test.tsx | outbound links open in the member\'s browser with no referrer, unchanged, and https only |
| T9 | Phone opens javascript:, intent: or http links | OutboundLink accepts https only | clients/android/cinema-helix/src/test/kotlin/app/helix/cinema/helix/HelixCulturalTest.kt | onlyHttpsLinksAreOffered |
| T10 | Viewing history used without consent | `becauseYouWatched` only with Curator consent | packages/backend/tests/culturalExperience.test.ts | XI-E: published reasons use history only with consent |
| T11 | A publisher re-ranks or injects Curator picks | Published reasons are additive lines on picks already made | packages/backend/tests/culturalExperience.test.ts | XI-E: published reasons are added to picks already made, never change them, and the member can switch them off |
| T12 | Revoked or suppressed content keeps appearing | Cumulative ledger applied to every experience | packages/backend/tests/culturalExperience.test.ts | a later generation that suppresses a work removes it from every experience; no stop is invented in its place |
| T13 | Withheld culture (anchor lost, expired) still served | Every experience answers 404 while withheld | packages/backend/tests/culturalExperience.test.ts | withheld culture hides every experience while ordinary Helix keeps working; turning the Bridge off restores the baseline |
| T14 | Route existence fingerprints a Bridge-off Home | Every route answers exactly like an unknown id | packages/backend/tests/culturalExperience.test.ts | while the Bridge is off every member experience answers exactly like an unknown id, and other answers carry no cultural field |
| T15 | Outside works mistaken for library titles | Separate layer; no card, poster, id or action | packages/backend/tests/culturalExperience.test.ts | XI-D: published relationships are a separate layer; outside works are plain public nodes with no Helix card |
| T16 | A saved programme keeps syncing with the publisher | Ordinary private collection, member's titles only | packages/backend/tests/culturalExperience.test.ts | XI-C: "Save as a programme" is an ordinary private collection of the member\'s own titles, with no link back |
| T17 | Development content served by a production Home | Profile refusal, including NODE_ENV=production | packages/backend/tests/culturalBridge.test.ts | without the explicit qualification profile, and always under NODE_ENV=production, development trust is refused |
| T18 | Restricted-rights or real data enters the public repository | Fixture rights audit | packages/backend/tests/culturalAssurance.test.ts | every synthetic fixture uses exportable rights classes, invented reserved-domain URLs and no real identifier namespace |
| T19 | Client misreads an unknown availability value as available | Unknown values map to Not in your libraries | clients/android/cinema-helix/src/test/kotlin/app/helix/cinema/helix/HelixCulturalTest.kt | unknownAvailabilityValueIsNotInLibrariesNeverAvailable |

Residual risks (not mitigated in this wave):

* `availabilityOf` runs identity proposal over title-matched visible items on each request; cost grows with a member's library.
* "Can't tell right now" is produced only by unconfirmed proposals, not by an unreachable Trusted Home.
* The web client loads typefaces from Google Fonts (pre-existing since Wave VII, unrelated to culture). The member visual
  review records this separately and fails on any other off-Home request.
