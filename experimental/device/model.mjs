// Standalone feasibility experiment. No import from the application bundle.
export const model = 'HuggingFaceTB/SmolLM2-135M-Instruct'
export const revision = '12fd25f77366fa6b3b4b768ec3050bf629380bac'
export const prefix = 'https://huggingface.co/' + model + '/resolve/' + revision + '/'
export const cacheName = 'auvren-device-smollm2-q4f16-' + revision
export const topics = Object.freeze({
  diversification:
    'Diversification spreads exposure across different assets. It cannot eliminate all risk.',
  volatility:
    'Volatility describes how much past returns varied. It does not predict the direction of future prices.',
  drawdown: 'Drawdown measures a decline from an earlier peak. It does not determine future recovery.',
})

const files = new Map([
  ['config.json', [861, '8eb740e8bbe4cff95ea7b4588d17a2432deb16e8075bc5828ff7ba9be94d982a']],
  ['generation_config.json', [132, '87b916edaaab66b3899b9d0dd0752727dff6666686da0504d89ae0a6e055a013']],
  ['tokenizer.json', [2104556, '9ca9acddb6525a194ec8ac7a87f24fbba7232a9a15ffa1af0c1224fcd888e47c']],
  ['tokenizer_config.json', [3764, '4ec77d44f62efeb38d7e044a1db318f6a939438425312dfa333b8382dbad98df']],
  ['special_tokens_map.json', [655, '2b7379f3ae813529281a5c602bc5a11c1d4e0a99107aaa597fe936c1e813ca52']],
  [
    'onnx/model_q4f16.onnx',
    [117691126, '9358cd4ce037c304621f8c194a525607ae7c5ea73239fcae4c21bd02f2e34ff7'],
  ],
])
export const maxModelBytes = Array.from(files.values()).reduce((n, [bytes]) => n + bytes, 0)
export const downloadBytes = maxModelBytes + 651545 + 53457 + 28747738

export async function supported(scope = globalThis) {
  const nav = scope.navigator
  if (
    !scope.isSecureContext ||
    !scope.caches ||
    !scope.crypto?.subtle ||
    !(nav?.deviceMemory >= 8) ||
    !nav.gpu ||
    !nav.storage?.estimate
  )
    return false
  try {
    const { usage, quota } = await nav.storage.estimate()
    if (!(quota - usage >= 320 * 1024 ** 2)) return false
    const adapter = await nav.gpu.requestAdapter()
    return Boolean(
      adapter?.features.has('shader-f16') &&
      adapter.limits.maxBufferSize >= 128 * 1024 ** 2 &&
      adapter.limits.maxStorageBufferBindingSize >= 128 * 1024 ** 2,
    )
  } catch {
    return false
  }
}

export function safeText(value, topic) {
  if (!Object.hasOwn(topics, topic) || typeof value !== 'string') return null
  const text = value.trim()
  if (
    text.length < 25 ||
    text.length > 300 ||
    !/^[A-Za-z ,.'()-]+[.]$/.test(text) ||
    !text.toLowerCase().includes(topic) ||
    /\b(?:buy|sell|profit\w*|guarantee\w*|risk-free|trade\w*|always|never|certain\w*|price target|should|must|recommend\w*|today|yesterday|https?|www)\b/i.test(
      text,
    )
  )
    return null
  return text
}

// CORS fetches never contain a user prompt, launch data, cookies or auth.
// Unknown optional model files return a local 404. No alternate weights.
export function modelReader(cache, progress, network = globalThis.fetch.bind(globalThis)) {
  return async (input) => {
    const url = String(input)
    const file = url.startsWith(prefix) ? url.slice(prefix.length) : ''
    const spec = files.get(file)
    if (!spec) return new globalThis.Response(null, { status: 404 })
    const [size, digest] = spec
    const cached = await cache.match(url)
    const response =
      cached ??
      (await network(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }))
    if (response.status !== 200 || !response.body) throw Error('Download failed')
    const reader = response.body.getReader()
    const bytes = new Uint8Array(size)
    let reported = 0
    let loaded = 0
    for (;;) {
      const item = await reader.read()
      if (item.done) break
      if (loaded + item.value.byteLength > size) {
        await reader.cancel()
        throw Error('Unexpected size')
      }
      bytes.set(item.value, loaded)
      loaded += item.value.byteLength
      if (loaded === size || loaded - reported >= 1024 ** 2) {
        progress({ file, loaded, size, cached: Boolean(cached) })
        reported = loaded
      }
    }
    const sum = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    const hex = Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('')
    if (loaded !== size || hex !== digest) {
      if (cached) await cache.delete(url)
      throw Error('Invalid model data')
    }
    const headers = {
      'Content-Length': String(size),
      'Content-Type': file.endsWith('.json') ? 'application/json' : 'application/octet-stream',
    }
    if (!cached) await cache.put(url, new globalThis.Response(bytes, { headers }))
    return new globalThis.Response(bytes, { headers })
  }
}
