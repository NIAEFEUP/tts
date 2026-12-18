import { spawnSync } from 'node:child_process'
import { stripVTControlCharacters } from 'node:util'

const regressionPattern = 'regression #'
const extraArgs = process.argv.slice(2)

const result = spawnSync(process.execPath, ['test', '-t', regressionPattern, ...extraArgs], {
  encoding: 'utf8',
  env: process.env,
})

if (result.error) {
  console.error(`Could not run the regression tests: ${result.error.message}`)
  process.exit(1)
}

process.stdout.write(result.stdout ?? '')
process.stderr.write(result.stderr ?? '')

if (result.status !== 0) {
  process.exit(result.status ?? 1)
}

const output = stripVTControlCharacters(`${result.stdout ?? ''}\n${result.stderr ?? ''}`)
const passCount = Number(output.match(/^\s*(\d+)\s+pass\s*$/m)?.[1] ?? 0)

if (passCount === 0) {
  const argNote = extraArgs.length > 0 ? ` with arguments: ${extraArgs.join(' ')}` : ''
  console.error(
    `No tests matched "${regressionPattern}"${argNote}. Add a \`regression #<issue>\` tag or check the test name filter.`,
  )
  process.exit(1)
}
