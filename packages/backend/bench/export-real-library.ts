/**
 * RETIRED in Wave VIII-R. This script exported every item of a library after a library-level opt-in only, which does not
 * make each item safe to export. Use the reviewed, two-step source-Home utility instead:
 *
 *   tsx scripts/export-library-metadata.ts --help
 *
 * (preview the exact items, exclude individual ones, then export only the reviewed set). Nothing here reads a database.
 */
process.stderr.write('bench/export-real-library.ts is retired. Use scripts/export-library-metadata.ts (preview, per-item exclusion, then reviewed export).\n')
process.exit(2)
