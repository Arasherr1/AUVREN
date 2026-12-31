import type { Page } from './app'

// Stationary decoration sized independently of the scroll container. Every
// path is a vector, and no background continuously animates or polls.
function Ribbon({ d, emerald = false, width = 1 }: { d: string; emerald?: boolean; width?: number }) {
  return (
    <g fill="none" stroke={emerald ? 'url(#jade)' : 'url(#azure)'}>
      <path d={d} strokeWidth={13 * width} opacity=".48" filter="url(#veil)" />
      <path d={d} strokeWidth={3 * width} opacity=".82" filter="url(#beam)" />
      <path d={d} strokeWidth={0.9 * width} />
    </g>
  )
}
function Orbit({ page }: { page: Page }) {
  switch (page) {
    case 'auv':
      return (
        <>
          <Ribbon d="M150 118 Q297 7 404 -21" width={1.25} />
          <Ribbon d="M177 117 Q356 4 425 46" emerald />
          <Ribbon d="M181 117 C319 31 430 66 328 135" emerald width={0.72} />
          <path fill="url(#aura)" d="M160 113Q270 18 392 -17L390 13Q302 9 160 113Z" />
        </>
      )
    case 'home':
      return (
        <>
          <path fill="url(#aura)" d="M-35 150Q97 91 168 -18L206 -18Q128 87 -35 150Z" />
          <Ribbon d="M-50 153 Q117 81 174 -29" width={0.78} />
          <Ribbon d="M206 121 Q318 70 370 -43" emerald width={1.14} />
          <path fill="url(#forest)" d="M201 123Q319 70 370 -43L412 -43Q323 72 201 123Z" />
        </>
      )
    case 'account':
      return (
        <>
          <Ribbon d="M206 91 Q318 70 336 -38" emerald />
          <g transform="rotate(-28 194 190)">
            <ellipse cx="194" cy="190" rx="106" ry="62" fill="url(#aura)" stroke="url(#azure)" />
            <Ribbon d="M88 190a106 62 0 0 1 212 0" />
          </g>
        </>
      )
    case 'notifications':
    case 'portfolio':
      return (
        <>
          {Array.from({ length: 11 }, (_, i) =>
            page === 'notifications' ? (
              <ellipse
                key={i}
                transform={'rotate(-32 207 90)'}
                cx={207}
                cy={90}
                rx={80 + 12 * i}
                ry={52 + 10 * i}
                fill="none"
                stroke="url(#azure)"
                opacity={0.52 - i * 0.027}
                strokeWidth=".6"
              />
            ) : (
              <path
                key={i}
                fill="none"
                d={`M${75 + i * 10} -26 C${180 + i * 4} ${180 - i * 12} ${220 + i * 6} ${-74 - i * 6} 429 ${135 - i * 15}`}
                stroke="url(#azure)"
                opacity=".56"
                strokeWidth=".65"
              />
            ),
          )}
          {page === 'notifications' && <Ribbon d="M292 -8Q395 47 315 138" width={0.65} />}
        </>
      )
    case 'markets':
    case 'ai':
      return (
        <>
          <Ribbon d="M108 158 Q326 10 412 106" width={0.7} />
          <path
            d="M113 -22C341 0 391 85 213 181M96 150 C280 -10 355 49 395 153"
            fill="none"
            stroke="url(#azure)"
            strokeWidth=".65"
          />
          {[
            { x: 316, y: 70 },
            { x: 255, y: 44 },
            { x: 375, y: 109 },
          ]
            .slice(0, page === 'ai' ? 3 : 1)
            .map(({ x, y }, i) => (
              <g key={x}>
                <circle cx={x} cy={y} r="7" filter="url(#node-blur)" fill={i ? '#03ffbc' : '#0cf'} />
                <circle cx={x} cy={y} r={i ? 3 : 1.8} fill={i ? '#2be7a9' : '#b5eaff'} />
              </g>
            ))}
        </>
      )
    default:
      return null
  }
}
export function Sky({ page }: { page: Page }) {
  return (
    <div className={'sky ' + page} aria-hidden="true">
      <svg viewBox="0 0 390 300" focusable="false">
        <defs>
          <linearGradient id="azure">
            <stop stopColor="#015cef" stopOpacity="0" />
            <stop offset=".32" stopColor="#055eff" />
            <stop offset=".56" stopColor="#48c5ff" />
            <stop offset=".71" stopColor="#1164ff" />
            <stop offset="1" stopColor="#2153e4" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="jade">
            <stop stopColor="#008877" stopOpacity="0" />
            <stop offset=".36" stopColor="#0aca95" />
            <stop offset=".61" stopColor="#1affb5" />
            <stop offset="1" stopColor="#046962" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="aura" x1="0" x2="1" y1="0" y2=".5">
            <stop stopColor="#0568ff" stopOpacity="0" />
            <stop offset=".65" stopColor="#0c68f8" stopOpacity=".23" />
            <stop offset="1" stopColor="#075cf4" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="forest" x1="0" x2="1" y1=".5" y2="1">
            <stop stopColor="#026c58" stopOpacity="0" />
            <stop offset=".67" stopColor="#13ee98" stopOpacity=".19" />
            <stop offset="1" stopColor="#046962" stopOpacity="0" />
          </linearGradient>
          <filter id="veil" x="-50%" y="-90%" width="200%" height="280%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
          <filter id="node-blur" x="-200%" y="-200%" width="500%" height="500%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <filter id="beam" x="-30%" y="-50%" width="160%" height="200%">
            <feGaussianBlur stdDeviation="2.8" />
          </filter>
        </defs>
        <Orbit page={page} />
      </svg>
      <svg viewBox="0 0 390 288" focusable="false">
        {page === 'auv' ? (
          <>
            <Ribbon d="M-32 166Q268 -54 413 107" width={1.3} />
            <Ribbon d="M106 85Q312 -26 421 117" emerald />
            <Ribbon d="M12 172 Q283 13 412 156" width={0.68} />
          </>
        ) : (
          <>
            <Ribbon d="M-46 128C121 22 207 98 353 9" width={0.92} />
            <Ribbon d="M-84 242C115 33 258 83 434 1" width={0.7} />
            <path fill="url(#aura)" d="M-46 128C121 22 207 98 353 9Q288 62 -46 188Z" />
          </>
        )}
        <Ribbon d="M84 305 Q170 254 411 227" width={1.1} />
        <Ribbon d="M183 325 Q359 236 429 183" emerald={page !== 'trade' && page !== 'portfolio'} />
      </svg>
    </div>
  )
}
