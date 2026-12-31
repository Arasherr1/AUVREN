import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { D1Database } from '@cloudflare/workers-types'

// Execute the production SQL against SQLite with transactional D1 batch
// semantics. HTTP integration tests also exercise the actual local Worker.
export function fixture(db: DatabaseSync) {
  return {
    prepare(query: string) {
      return {
        bind(...args: SQLInputValue[]) {
          const statement = db.prepare(query)
          return {
            async first() {
              return statement.get(...args) ?? null
            },
            async all() {
              return { results: statement.all(...args) }
            },
            run() {
              return { results: statement.all(...args) }
            },
          }
        },
      }
    },
    async batch(statements: Array<{ run(): unknown }>) {
      db.exec('BEGIN')
      try {
        const results = statements.map((statement) => statement.run())
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  } as unknown as D1Database
}
