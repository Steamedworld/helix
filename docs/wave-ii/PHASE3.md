# Wave II — Phase 3: Living media library

## What existed
- Scanner: files already in the database were skipped unconditionally (no change detection), no progress or cancellation, concurrent scans of one library were possible, and remote (Trusted Home) libraries could be submitted for a filesystem scan.
- Movie matching used **title only**: *Dune (1984)* and *Dune (2021)* merged into one item, and a film was attached to a series with the same title in the same library.
- Genres returned by TMDB were discarded; no cast or crew; enrichment overwrote every field, so manual corrections could not persist.
- Search: `title LIKE '%q%'`. No collections.

## What was implemented

### Scanner
- **Change detection**: size + modification time (`media_files.mtime_ms`). A changed file is refreshed and re-analysed (stream probe reset). Files indexed before this migration get a baseline on the first rescan and are not treated as changed.
- **Matching**: year-aware (same title, different year ⇒ different film; an undated item still absorbs a dated file when it is the only candidate), kind-aware (a film never joins a series), and **editions** (`{edition-…}` tag or keywords such as Director's Cut, Final Cut, Extended, Theatrical, Unrated, Remastered, IMAX) become version labels of one item.
- **Progress and cancellation**: `GET /libraries/:id/scan-status` adds `progress` (phase, files processed, added/updated/skipped/missing) and `lastScan`; `POST /libraries/:id/scan/cancel` stops at the next file boundary (work already done is kept). One scan per library (409 otherwise); non-local libraries are refused (409).
- Missing files are still only marked `missing_at` — **original media and rows are never deleted**.

### Metadata quality
- Genres (`media_genres`) and credits (`media_people`: principal cast top 15, directors, writers, series creators) are stored from TMDB (`append_to_response=…,credits`).
- **Field locks** (`media_items.locked_fields`): `PATCH /api/v1/media/:id/metadata` (admin) edits title, sort title, original title, year, overview, release date, content rating, runtime, genres, people; every edited field is locked and skipped by enrichment and re-matching until `unlock` is sent. Validation rejects unknown fields (including any path field).
- `GET /api/v1/media/:id/credits` — genres + people for viewers who can see the item; locked fields only for admins.

### Search
- `media_search` FTS5 table (title, original title, overview, genres, people; `unicode61 remove_diacritics 2`) — derived data, rebuilt automatically when it drifts from the catalog and on demand (`POST /api/v1/admin/search/rebuild`).
- `GET /api/v1/search` — free text (BM25 ranked; title weighted highest; prefix matching; FTS operators in user input are neutralised) or browse without `q`; filters: kind, genre, person, year range, library, unwatched (per viewer); sort: relevance/title/year/added. Episode hits lift to their series unless `kind=episode`. Substring fallback when FTS5 is unavailable.
- **Semantic extension point**: `registerSearchProvider({ id, search })` — additional providers (e.g. local embeddings) are merged with lexical results by reciprocal-rank fusion. Results are always re-filtered by the viewer's permissions, whatever a provider returns. No semantic provider ships (no mandatory model or cloud dependency).
- `GET /api/v1/genres` — genres with counts in the viewer's libraries.

### Collections
- Manual (ordered, up to 2,000 items) and smart (validated rules: kinds, genres, person, year range, libraries, unwatched, sort, limit ≤ 200).
- **Private** collections are visible only to their owner — not to admins. **Household** collections are created/edited by admins and visible to all members. Items are filtered per viewer by library permissions; a member cannot add media they cannot see. Collections are removed with their owner.
- Routes: `GET/POST /collections`, `GET/PATCH/DELETE /collections/:id`, `POST /collections/:id/items`, `DELETE /collections/:id/items/:itemId`, `PUT /collections/:id/order`, `GET /media/:id/collections`.

### Presentation
- **Search** page (debounced, URL-addressable filters, stale responses dropped, calm empty states, load more).
- **Collections** index and detail (create hand-picked or smart, household sharing for admins, reorder/remove, confirmed delete).
- Film/series pages show genres (link to browse), cast & crew (link to search) and an **Add to collection** menu.
- Shared tile component with watched / in-progress / unavailable / Trusted Home badges; responsive grid. Cards never carry filesystem paths.

## Defects fixed
1. Same-title films with different years merged into one item.
2. A film merged into a same-titled series in the same library.
3. Changed files were never re-analysed.
4. Concurrent scans of one library were allowed; remote libraries could be submitted for a filesystem walk.
5. Provider genres were discarded; manual metadata could not survive enrichment.

## Tests
- `tests/livingLibrary.test.ts` (29): matching, editions, change detection, missing/reappear, cancellation, scan routes, credits, locks, edit validation, search (prefix, diacritics, person, operators, episode lifting, filters, permission isolation, unwatched per viewer, parameter validation, no paths), extension provider fusion + permission enforcement, index drift rebuild, FTS fallback, collections (privacy incl. admins, household filtering, add-unseen refusal, smart rules validation, ordering, membership, owner cascade). 11 of these fail with the previous matching logic restored.
- `tests/waveIIMigrations.test.ts` (1): a populated pre-Wave-II database is upgraded through 0020/0021 with every row intact, and the search index is built from it.
- Frontend: `Search.test.tsx` (4), `ItemLibraryPanel.test.tsx` (3).

## Migration notes
`0021_living_library` adds two nullable columns and new tables only. The FTS index is populated on first start. Rolling back leaves the new tables unused.

## Limitations
- Matching still keys on the parsed title; a provider rename after enrichment can cause a later file with the original filename title to create a new item (pre-existing behaviour).
- No fuzzy (typo-tolerant) matching beyond prefix search; trigram/semantic providers can be added through the extension point.
- Scan progress and encoder qualification are in-process state and reset on restart.
- Remote (Trusted Home) catalog items are searchable when they are synced into a permitted library; their genres/credits are not federated.
