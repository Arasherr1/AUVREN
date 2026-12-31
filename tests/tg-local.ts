import { DatabaseSync } from 'node:sqlite'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'
import type { Database } from '../serverless/store'

// Only model the schema builders we actually declare. Running the checked-in
// schema here catches mismatched SQL column, index and table names.
function schema(sqlite: DatabaseSync) {
  const column = (type: string) => (name: string) => ({
    name,
    definition: type,
    notNull() {
      this.definition += ' NOT NULL'
      return this
    },
  })
  type Column = ReturnType<ReturnType<typeof column>>
  const index = (type: string) => (name: string) => ({
    on(...cols: Column[]) {
      return (table: string) =>
        sqlite.exec(
          'CREATE ' +
            type +
            ' INDEX ' +
            name +
            ' ON ' +
            table +
            '(' +
            cols.map((c) => c.name).join(',') +
            ')',
        )
    },
  })
  function table(
    name: string,
    columns: Record<string, Column>,
    extra: (cols: Record<string, Column>) => Record<string, (name: string) => void>,
  ) {
    sqlite.exec(
      'CREATE TABLE ' +
        name +
        '(' +
        Object.values(columns)
          .map((c) => c.name + ' ' + c.definition)
          .join(',') +
        ')',
    )
    for (const create of Object.values(extra(columns))) create(name)
  }
  const sdk = {
    table,
    integer: column('INTEGER'),
    text: column('TEXT'),
    index: index(''),
    uniqueIndex: index('UNIQUE'),
  }
  const js = buildSync({
    entryPoints: ['tgcloud/schema.js'],
    bundle: true,
    external: ['sdk/db'],
    format: 'cjs',
    write: false,
  })
  runInNewContext(js.outputFiles[0].text, {
    module: { exports: {} },
    require: (name: string) => {
      if (name === 'sdk/db') return sdk
      throw Error('Unexpected import ' + name)
    },
  })
}

export function createRuntime() {
  const sqlite = new DatabaseSync(':memory:')
  schema(sqlite)
  const db: Database = {
    async get<T>(sql: string, params: Record<string, string | number> = {}) {
      return (sqlite.prepare(sql).get(params) as T | undefined) ?? null
    },
    async all<T>(sql: string, params: Record<string, string | number>) {
      return sqlite.prepare(sql).all(params) as T[]
    },
    async run(sql, params) {
      const { changes } = sqlite.prepare(sql).run(params)
      return { rowsAffected: Number(changes) }
    },
  }
  const rates = new Map<string, number>()
  const cache = {
    async incr(key: string, by: number) {
      const count = (rates.get(key) ?? 0) + by
      rates.set(key, count)
      return count
    },
  }
  return { db, cache, sqlite }
}
