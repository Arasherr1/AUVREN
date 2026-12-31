// Curated Wallex spot pairs and local practice symbols. See docs/asset-licenses.json.
const colors: Record<string, string> = {
  BTC: '#F7931A',
  ETH: '#98aaff',
  SOL: '#78e4cf',
  ZEC: '#ECB244',
  DASH: '#008DE4',
  XAUT: '#D3B25B',
  XRP: '#b9cad9',
  BNB: '#F0B90B',
  PEPE: '#4F9843',
  TRX: '#C4342B',
  ENJ: '#9468FF',
  ARB: '#a3b8d3',
  USDC: '#0B53BF',
  DOGE: '#eed377',
  PAXG: '#EFE812',
  ADA: '#246DD3',
  NEAR: '#00EC97',
  LTC: '#5d9be9',
  SHIB: '#EB9A2E',
  LINK: '#5e88ff',
  BCH: '#58BE92',
  CAKE: '#FBD984',
  DOT: '#E6007A',
  AAVE: '#9391F7',
  KAS: '#71C9BB',
  UNI: '#FF0A6F',
  SAND: '#00AEEF',
  CHZ: '#CD0124',
  ALGO: '#a3b8d3',
  AVAX: '#E84142',
  ATOM: '#959de0',
  '1INCH': '#94A6C3',
  FET: '#1A1E21',
  SUI: '#4BA2FF',
  HBAR: '#a3b8d3',
  FIL: '#0090FF',
  SEI: '#90305C',
  CRV: '#F4BA0C',
  ICP: '#46ABE3',
  GRT: '#6F4CFF',
  TON: '#1da3ff',
  USDT: '#33c599',
}
// Never take an image URL from provider input. A pair id is required to match
// exactly whenever the caller supplies one. No substring/wrapped-token aliases.
export function lookupIcon(symbol: string, instrumentId?: string, role: 'base' | 'quote' = 'base') {
  if (!/^[A-Z0-9]{1,24}$/.test(symbol)) return null
  if (
    instrumentId !== undefined &&
    (role === 'quote'
      ? symbol !== 'USDT' || !/^wallex:[A-Z0-9]{1,24}USDT$/.test(instrumentId)
      : instrumentId !== 'wallex:' + symbol + 'USDT' || symbol === 'USDT')
  )
    return null
  if (symbol === 'AUV' && !instrumentId) return { src: '/AUV-mark.svg', color: '#20DCA3' }
  return Object.hasOwn(colors, symbol)
    ? { src: '/crypto/' + symbol + '.svg', color: colors[symbol] }
    : null
}
