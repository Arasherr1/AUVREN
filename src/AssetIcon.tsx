import { memo, useState, type CSSProperties } from 'react'
import { lookupIcon } from './asset-registry'

interface Props {
  symbol: string
  instrumentId?: string
  side?: 'base' | 'quote'
  size?: number
}
export const AssetIcon = memo(function AssetIcon({ symbol, instrumentId, side, size = 32 }: Props) {
  const icon = lookupIcon(symbol, instrumentId, side)
  const [failed, setFailed] = useState('')
  const style = {
    width: size,
    height: size,
    fontSize: size * 0.38,
    '--tint': icon?.color ?? '#9aadcd',
  } as CSSProperties
  return (
    <span aria-hidden="true" className="coin" style={style}>
      {icon && icon.src !== failed ? (
        <img
          src={icon.src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(icon.src)}
        />
      ) : symbol === 'USD' ? (
        '$'
      ) : (
        symbol.replace(/[^A-Z0-9]/g, '').slice(0, size >= 32 ? 2 : 1) || '·'
      )}
    </span>
  )
})
