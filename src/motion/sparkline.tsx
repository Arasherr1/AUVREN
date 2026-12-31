// Blacknest Motion UI. The compact version keeps the sampler and geometry,
// leaving scrubbing to the full-size market and portfolio charts.
import { useId, useMemo } from 'react'
import { motion, useReducedMotion } from 'motion/react'
type Point = [number, number]
/** Space kept above the highest and below the lowest point, and half the line width. */
const inset = 5

/** A smooth line through every point, sampled densely in unit space (x and y both 0 to 1, y up). Monotone cubic tangents keep it from swinging past the data. */
function curveFor(data: number[]): Point[] {
  const min = Math.min(...data),
    span = Math.max(...data) - min
  const ys = data.map((value) => (span ? (value - min) / span : 0.5))
  const last = ys.length - 1,
    step = 1 / last
  const slopes = ys.slice(1).map((y, index) => (y - ys[index]!) / step)
  const tangents = ys.map((_, index) =>
    index === 0 || index === last
      ? slopes[0]!
      : (Math.sign(slopes[index - 1]!) + Math.sign(slopes[index]!)) *
          Math.min(
            Math.abs(slopes[index - 1]!),
            Math.abs(slopes[index]!),
            Math.abs(slopes[index - 1]! + slopes[index]!) / 4,
          ) || 0,
  )
  if (last > 1) {
    tangents[0] = (3 * slopes[0]! - tangents[1]!) / 2
    tangents[last] = (3 * slopes[last - 1]! - tangents[last - 1]!) / 2
  }
  const samples = Math.max(1, Math.min(16, Math.round(128 / last)))
  const points: Point[] = []
  for (let index = 0; index < last; index++)
    for (let sample = 0; sample < samples; sample++) {
      const t = sample / samples,
        t2 = t * t,
        t3 = t2 * t
      const y =
        (2 * t3 - 3 * t2 + 1) * ys[index]! +
        (t3 - 2 * t2 + t) * step * tangents[index]! +
        (3 * t2 - 2 * t3) * ys[index + 1]! +
        (t3 - t2) * step * tangents[index + 1]!
      points.push([(index + t) * step, Math.min(1, Math.max(0, y))])
    }
  points.push([1, ys[last]!])
  return points
}

/** Height of the sampled line at x, straight between samples. */
function heightAt(shape: Point[], x: number) {
  let low = 0,
    high = shape.length - 1
  if (x <= shape[low]![0]) return shape[low]![1]
  if (x >= shape[high]![0]) return shape[high]![1]
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (shape[middle]![0] < x) low = middle
    else high = middle
  }
  const [x0, y0] = shape[low]!,
    [x1, y1] = shape[high]!
  return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
}

/** Every drawn string for one frame, in the chart's own pixels so strokes and dots stay round at any width. */
function geometryOf(shape: Point[], w: number, h: number, at: number) {
  const toY = (y: number) => inset + (1 - y) * (h - inset * 2)
  const points = shape.map(([x, y]): Point => [x * w, toY(y)])
  const pairs = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`)
  const cx = at * w,
    cy = toY(heightAt(shape, at))
  return {
    points,
    line: pairs.join(' '),
    trail: `M${pairs.join('L')}`,
    fill: `M${pairs.join('L')}L${w},${h}L0,${h}Z`,
    dot: `${cx},${cy} ${cx},${cy}`,
    cx,
  }
}

export function Sparkline({ data, color = '#30baff' }: { data: number[]; color?: string }) {
  const id = useId()
  const reduce = useReducedMotion()
  const { line, fill, dot } = useMemo(
    () => geometryOf(curveFor(data.length > 1 ? data : [0, 0]), 150, 52, 1),
    [data],
  )
  if (data.length < 2)
    return (
      <span className="spark no-spark" aria-label="No price history">
        —
      </span>
    )
  return (
    <svg
      viewBox="-4 0 158 56"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="spark"
      style={{ color }}
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".42" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id})`} d={fill} />
      <motion.polyline
        initial={reduce ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.32 }}
        points={line}
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
        strokeLinecap="round"
        fill="none"
      />
      <polyline points={dot} stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
    </svg>
  )
}
