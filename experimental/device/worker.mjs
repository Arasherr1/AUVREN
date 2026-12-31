import { cacheName, model, modelReader, revision, safeText, supported, topics } from './model.mjs'

const send = (state, details = {}) => globalThis.postMessage({ state, ...details })
let started = false

async function explain(data) {
  if (
    started ||
    data?.consent !== true ||
    !Object.hasOwn(topics, data.topic) ||
    typeof data.topic !== 'string'
  ) {
    send('blocked')
    return
  }
  started = true
  if (!(await supported())) return send('unsupported')
  send('initializing')
  // Supplied exclusively in an isolated local test directory. Not vendored.
  const { env, pipeline } = await import('./vendor/transformers.min.js')
  const cache = await globalThis.caches.open(cacheName)
  env.allowLocalModels = false
  env.useBrowserCache = false
  env.useCustomCache = false
  env.useWasmCache = false
  env.fetch = modelReader(cache, (details) => send('loading', details))
  const wasm = env.backends.onnx.wasm
  wasm.numThreads = 1
  wasm.wasmPaths = {
    wasm: new globalThis.URL('./vendor/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href,
    mjs: new globalThis.URL('./vendor/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url).href,
  }
  const generate = await pipeline('text-generation', model, {
    revision,
    dtype: 'q4f16',
    device: 'webgpu',
  })
  try {
    send('generating')
    const messages = [
      {
        role: 'system',
        content:
          'Explain a supplied educational definition in one short English sentence. Use the main term. No numbers, forecasts, recommendations or new claims.',
      },
      { role: 'user', content: topics[data.topic] },
    ]
    const [result] = await generate(messages, { max_new_tokens: 64, do_sample: false })
    const answer = result?.generated_text?.at(-1)
    const text = answer?.role === 'assistant' ? safeText(answer.content, data.topic) : null
    if (text) send('complete', { text })
    else send('rejected')
  } finally {
    await generate.dispose()
  }
}

globalThis.onmessage = (event) => explain(event.data).catch(() => send('unavailable'))
