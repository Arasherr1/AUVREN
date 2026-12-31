import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AssetIcon } from '../src/AssetIcon'
import { lookupIcon } from '../src/asset-registry'

describe('licensed asset registry', () => {
  it('does not alias unsupported instruments, wrapped assets or credits', () => {
    expect(lookupIcon('BTC', 'wallex:BTCUSDT')?.src).toBe('/crypto/BTC.svg')
    expect(lookupIcon('USDT', 'wallex:BTCUSDT', 'quote')?.src).toBe('/crypto/USDT.svg')
    expect(lookupIcon('BTC', 'wallex:BTCIRT')).toBeNull()
    expect(lookupIcon('ETH', 'wallex:BTCUSDT')).toBeNull()
    expect(lookupIcon('BTC', 'other:BTCUSDT')).toBeNull()
    expect(lookupIcon('AUV', 'wallex:AUVUSDT')).toBeNull()
    expect(lookupIcon('AUV')?.src).toBe('/AUV-mark.svg')
    for (const token of ['WBTC', 'BTCUSDT', '__proto__', '/BTC', 'GIGGLE'])
      expect(lookupIcon(token)).toBeNull()
  })
  it('reserves square layout space for all eight requested sizes', () => {
    for (const size of [16, 20, 24, 32, 40, 48, 64, 96]) {
      const html = renderToStaticMarkup(createElement(AssetIcon, { symbol: 'ETH', size }))
      expect(html).toContain('width:' + size + 'px;height:' + size + 'px')
      expect(html).toContain('width="' + size + '" height="' + size + '"')
      expect(html).toContain('loading="lazy"')
    }
  })
  it('pins every local logo, restricts SVGs to inert vector drawing and internal gradients', () => {
    const manifest = JSON.parse(readFileSync('docs/asset-licenses.json', 'utf8'))
    expect(manifest.license).toBe('MIT')
    const files = readdirSync('public/crypto').sort()
    expect(files).toEqual(
      Object.keys(manifest.sources)
        .map((s) => s + '.svg')
        .sort(),
    )
    for (const file of files) {
      const base = file.split('.')[0]
      const svg = readFileSync('public/crypto/' + file, 'utf8')
      expect(lookupIcon(base)?.src).toBe('/crypto/' + file)
      expect(createHash('sha256').update(svg).digest('hex')).toBe(manifest.sources[base].sha256)
      expect(svg).toMatch(/^<svg .*viewBox="0 0 24 24"/)
      expect(svg).not.toMatch(
        /on\w+=|href|style=|url\((?!#)|<(?!\/?(?:svg|path|defs|linearGradient|stop)\b)/i,
      )
    }
  })
})
