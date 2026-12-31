// Trade quantities and prices have separate 18-place scales. Persistent JSON
// uses decimal strings for atoms. Never coerce an atom count through Number.
export const assetDecimals = 18
export const assetScale = 10n ** BigInt(assetDecimals)
const productScale = (assetScale * assetScale) / 100n
export const largestCents = BigInt(Number.MAX_SAFE_INTEGER)

export function decimalAtoms(input: unknown, places = assetDecimals, precision = places): bigint | null {
  if (
    typeof input !== 'string' ||
    input.length > 40 ||
    !Number.isInteger(places) ||
    places < 0 ||
    places > assetDecimals ||
    !Number.isInteger(precision) ||
    precision < 0 ||
    precision > places ||
    !/^(?:\d{1,18}(?:\.\d{0,18})?|\.\d{1,18})$/.test(input)
  )
    return null
  const [whole, fraction = ''] = input.split('.')
  // Allow decimal padding from provider responses and the Max button.
  if (fraction.replace(/0+$/, '').length > precision) return null
  return BigInt((whole || '0') + fraction.slice(0, places).padEnd(places, '0'))
}

export function displayAtoms(atoms: bigint, places = assetDecimals): string {
  const digits = atoms.toString().padStart(places + 1, '0')
  if (!places) return digits
  const tail = digits.slice(-places).replace(/0+$/, '')
  return digits.slice(0, -places) + (tail ? '.' + tail : '')
}

export function valueCents(atoms: bigint, price: bigint): bigint {
  return (atoms * price + productScale / 2n) / productScale
}

export function unitsForAmount(cents: bigint, price: bigint, precision: number): bigint {
  const step = 10n ** BigInt(assetDecimals - precision)
  return ((cents * productScale) / price / step) * step
}

// Existing simulated fees are 10 basis points, rounded up to a whole cent.
export const paperFeeCents = (cents: bigint) => (cents + 999n) / 1000n
