// Collect the license text of installed production dependencies without
// downloading anything. Use pnpm's dependency graph from the frozen install.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import process from 'node:process'
const [root] = JSON.parse(
  execFileSync('pnpm', ['list', '--prod', '--depth', 'Infinity', '--json'], { encoding: 'utf8' }),
)
const notices = new Map()
function visit(pkg) {
  for (const [name, child] of Object.entries(pkg.dependencies ?? {})) {
    const key = name + '@' + child.version
    if (!notices.has(key)) {
      const license = readdirSync(child.path).find((f) => /^(LICEN[CS]E|COPYING)(\.md|\.txt)?$/i.test(f))
      if (!license) {
        process.exitCode = 1
        console.error('Missing license for ' + key)
        continue
      }
      notices.set(
        key,
        readFileSync(child.path + '/' + license, 'utf8')
          .replace(/[ \t\r]+$/gm, '')
          .trim(),
      )
    }
    visit(child)
  }
}
visit(root)
const output = Array.from(notices.keys())
  .sort()
  .map((key) => key + '\n\n' + notices.get(key))
  .join('\n\n---\n\n')
console.log('Runtime license files:', notices.size)
if (!process.exitCode) writeFileSync('public/DEPENDENCY-LICENSES.txt', output + '\n')
