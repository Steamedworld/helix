/** Child process for the process-interruption qualification. Never imported by tests; spawned with tsx. */
import { createDb } from '../../src/db/client'
import { makeContext } from '../../src/services/admin/context'
import { executeApproved, registerAction } from '../../src/services/admin/actions'
import '../../src/services/admin/registry'
import { crashAction } from './crashAction'

async function main() {
  const [dataDir, nodeId, previewId, approvalId, token, userId, contextRef, secret] = process.argv.slice(2)
  const db = createDb(`${dataDir}/test.db`)
  registerAction(crashAction)
  const ctx = makeContext(db, dataDir, nodeId)
  const r = await executeApproved(ctx, { userId, contextRef }, previewId, approvalId, token, secret ? { secret } : {})
  if (!r.ok) { process.stderr.write(`refused:${r.code}\n`); process.exit(2) }
  // Wait for the run to finish (or for the parent to kill this process).
  const { actionsIdle } = await import('../../src/services/admin/actions')
  await actionsIdle(); process.exit(0)
}
main().catch((e) => { process.stderr.write(`child error ${(e as Error).message}\n`); process.exit(3) })
