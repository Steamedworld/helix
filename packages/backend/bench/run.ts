import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { runBenchmark, providerFromEnv, toMarkdown } from './runner'

async function main() {
  const p = await providerFromEnv()
  const report = await runBenchmark({ provider: p.kind, embedder: p.embedder })
  const out = join(__dirname, 'out')
  mkdirSync(out, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  writeFileSync(join(out, `report-${p.kind}-${stamp}.json`), JSON.stringify(report, null, 2))
  const md = toMarkdown(report)
  writeFileSync(join(out, `report-${p.kind}-${stamp}.md`), md)
  console.log(md)
}
void main()
