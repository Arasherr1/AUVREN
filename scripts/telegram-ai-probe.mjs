// This function is also sent as source to TGCloud's management run API.
// Keep it self-contained. Neither the stored credential nor the provider
// payload may leave this function. Returning an allowlisted enum avoids
// trusting a remote error body (even if a provider echoes a credential).
export async function inspectAccess(config, request) {
  const origin = 'https://api.cloudflare.com/client/v4'
  const headers = { Authorization: 'Bearer ' + config.token }
  async function read(path) {
    const url = origin + path
    const res = await request(url, { method: 'GET', headers, redirect: 'error' })
    if (!res.ok || (res.url && res.url !== url)) return null
    const text = await res.text()
    if (text.length > 65536) return null
    const data = JSON.parse(text)
    return data?.success === true ? data.result : null
  }
  try {
    const token = await read('/user/tokens/verify')
    if (token?.status !== 'active') return 'unverified'
    const models = await read(
      '/accounts/' + config.accountId + '/ai/models/search?search=gemma-4-26b-a4b-it',
    )
    return Array.isArray(models) && models.some((m) => m.name === '@cf/google/gemma-4-26b-a4b-it')
      ? 'readable'
      : 'scope-unknown'
  } catch {
    return 'unverified'
  }
}
