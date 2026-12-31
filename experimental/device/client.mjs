import { cacheName, supported, topics } from './model.mjs'

export function experiment(update, scope = globalThis) {
  let worker, timer
  let attempt = 0
  function stop() {
    attempt++
    scope.clearTimeout(timer)
    worker?.terminate()
    worker = null
  }
  function cancel() {
    stop()
    update({ state: 'cancelled' })
  }
  async function remove() {
    stop()
    try {
      await scope.caches.delete(cacheName)
      update({ state: 'removed' })
    } catch {
      update({ state: 'unavailable' })
    }
  }
  async function run(topic, consent) {
    stop()
    const id = attempt
    if (consent !== true || typeof topic !== 'string' || !Object.hasOwn(topics, topic))
      return update({ state: 'blocked' })
    update({ state: 'checking' })
    const compatible = scope.Worker && (await supported(scope))
    if (id !== attempt) return
    if (!compatible) return update({ state: 'unsupported' })
    function finish(state) {
      if (id !== attempt) return
      stop()
      update(state)
    }
    const timeout = (ms) => {
      scope.clearTimeout(timer)
      timer = scope.setTimeout(() => finish({ state: 'timeout' }), ms)
    }
    try {
      worker = new scope.Worker(new scope.URL('./worker.mjs', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => {
        if (id !== attempt) return
        if (data.state === 'generating') timeout(30000)
        if (['loading', 'generating', 'initializing'].includes(data.state)) update(data)
        else finish(data)
      }
      worker.onerror = () => finish({ state: 'unavailable' })
      timeout(240000)
      worker.postMessage({ topic, consent: true })
    } catch {
      finish({ state: 'unavailable' })
    }
  }
  return { run, cancel, remove }
}
