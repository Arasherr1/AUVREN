export const configKey = 'auvren:gemma4:config'

export function verifiedConfig(
  value: unknown,
): value is { accountId: string; token: string; plan: 'verified-free' } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'plan' in value &&
    value.plan === 'verified-free' &&
    'accountId' in value &&
    typeof value.accountId === 'string' &&
    /^[a-f0-9]{32}$/i.test(value.accountId) &&
    'token' in value &&
    typeof value.token === 'string' &&
    /^[A-Za-z0-9._-]{20,256}$/.test(value.token)
  )
}
