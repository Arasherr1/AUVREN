import test from 'node:test'
import assert from 'node:assert/strict'
import { experiment } from './client.mjs'
import { cacheName, downloadBytes, modelReader, prefix, safeText, supported } from './model.mjs'

function device() {
  const workers = [],
    deleted = [],
    events = []
  const scope = {
    isSecureContext: true,
    crypto: globalThis.crypto,
    URL: globalThis.URL,
    clearTimeout: globalThis.clearTimeout,
    setTimeout: globalThis.setTimeout,
    caches: {
      async delete(name) {
        deleted.push(name)
      },
    },
    navigator: {
      deviceMemory: 8,
      storage: {
        async estimate() {
          return { usage: 1, quota: 1024 ** 3 }
        },
      },
      gpu: {
        async requestAdapter() {
          return {
            limits: { maxBufferSize: 256 * 1024 ** 2, maxStorageBufferBindingSize: 128 * 1024 ** 2 },
            features: new Set(['shader-f16']),
          }
        },
      },
    },
    Worker: class {
      constructor() {
        workers.push(this)
      }
      terminate() {
        this.stopped = true
      }
      postMessage(message) {
        this.message = message
      }
    },
  }
  return { scope, workers, deleted, events, client: experiment((e) => events.push(e), scope) }
}

test('no automatic start, no arbitrary prompt and no download without consent', async () => {
  const { client, workers, events } = device()
  assert.equal(downloadBytes, 149253834)
  await client.run('volatility', false)
  await client.run('arbitrary text', true)
  assert.deepEqual(events, [{ state: 'blocked' }, { state: 'blocked' }])
  assert.equal(workers.length, 0)
})

test('memory, secure origin, storage and GPU capabilities fail closed', async () => {
  const { scope } = device()
  assert.equal(await supported(scope), true)
  assert.equal(await supported({ ...scope, isSecureContext: false }), false)
  scope.navigator.deviceMemory = 4
  assert.equal(await supported(scope), false)
  scope.navigator.deviceMemory = 8
  scope.navigator.storage.estimate = async () => ({ quota: 12, usage: 11 })
  assert.equal(await supported(scope), false)
  const other = device()
  other.scope.navigator.gpu.requestAdapter = async () => null
  await other.client.run('volatility', true)
  assert.equal(other.events.at(-1).state, 'unsupported')
  assert.equal(other.workers.length, 0)
})

test('cancel races, late replies, progress and removal stay isolated', async () => {
  const { client, workers, events, deleted } = device()
  const pending = client.run('volatility', true)
  client.cancel()
  await pending
  assert.equal(workers.length, 0)
  await client.run('drawdown', true)
  assert.deepEqual(workers[0].message, { consent: true, topic: 'drawdown' })
  workers[0].onmessage({ data: { state: 'loading', loaded: 2, size: 10 } })
  assert.equal(events.at(-1).loaded, 2)
  client.cancel()
  workers[0].onmessage({ data: { state: 'complete' } })
  assert.equal(events.at(-1).state, 'cancelled')
  assert.equal(workers[0].stopped, true)
  await client.run('drawdown', true)
  await client.remove()
  assert.equal(workers[1].stopped, true)
  assert.deepEqual(deleted, [cacheName])
  assert.equal(events.at(-1).state, 'removed')
})

test('rejects unapproved resources and corrupted model bytes, strips cookies', async () => {
  const hits = []
  const cache = {
    async match() {
      return null
    },
    async put() {
      assert.fail('Invalid entry stored')
    },
  }
  const reader = modelReader(
    cache,
    () => {},
    async (url, options) => {
      hits.push({ url, options })
      return new globalThis.Response(new Uint8Array(861))
    },
  )
  assert.equal((await reader('https://invalid.example/')).status, 404)
  assert.equal((await reader(prefix + 'onnx/model.onnx')).status, 404)
  assert.equal(hits.length, 0)
  await assert.rejects(reader(prefix + 'config.json'), /Invalid model data/)
  assert.equal(hits.length, 1)
  assert.deepEqual(hits[0].options, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
  })
})

test('only short English explanatory text on the requested topic is displayed', () => {
  const safe = 'Volatility measures the variation in historical returns.'
  assert.equal(safeText(safe, 'volatility'), safe)
  for (const text of [
    safe + ' Buy today.',
    safe + '<script>',
    safe + ' Expected returns are 30%.',
    safe + ' Guaranteed profit.',
    safe + ' Visit https://invalid.example.',
  ])
    assert.equal(safeText(text, 'volatility'), null)
  assert.equal(safeText(safe, 'drawdown'), null)
})
