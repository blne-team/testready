/**
 * A plot (design/learning.md §5.3): functions of `x` drawn over a range, and sets of points, on one pair of axes. Only
 * plain arithmetic is admitted in its expressions: numbers, `x`, `pi` and `e`, the operators `+ - * / ^`, brackets, and the
 * functions in `plotFunctions`. This module holds a plot's bounds and vocabulary; `plot-expression.ts` reads and checks
 * the expressions with mathjs, so only what parses or draws a plot loads the parser.
 */

/**
 * Bounds of a plot: `expressionChars` of one expression, at most `graphs` functions and point sets together, `points`
 * points in one set, axis ends within `coordinate` of zero, and `labelChars` of an axis label. A plot without a `y` range
 * fits its graphs: its functions sampled at `samples` values of `x`, with `margin` of the range added above and below.
 *
 * Reading an expression is the costliest check of any object: mathjs parses about 7 characters of expressions a
 * microsecond in workerd once warm, and its first parse on a new isolate costs a few milliseconds more, so a save of
 * 256 KB of them would take 32 ms of CPU, past the Free plan's 10 ms (`tests/cpu-budget.test.ts`). One request (a board
 * save, a lesson save) and one lesson page carry at most `saveExpressionChars` of them, the expressions of one plot of
 * the largest size; the browser splits a board's changes and a lesson's pages into saves within it.
 */
const graphs = 20
const expressionChars = 500
export const plotLimits = {
  expressionChars, graphs, points: 5000, coordinate: 1_000_000, labelChars: 120, samples: 200, margin: 0.1, saveExpressionChars: graphs * expressionChars,
} as const

/**
 * The characters of the plot expressions among `objects`, as a request carries them before they are read (any value),
 * a taught page's among them: what reading them costs, bounded by `plotLimits.saveExpressionChars`.
 */
export function plotExpressionChars(objects: unknown): number {
  if (!Array.isArray(objects)) return 0
  let chars = 0
  for (const object of objects as unknown[]) {
    if (!object || typeof object !== 'object') continue
    const { kind, graphs, page } = object as { kind?: unknown; graphs?: unknown; page?: { objects?: unknown } | null }
    if (kind === 'plot' && Array.isArray(graphs)) {
      for (const graph of graphs as unknown[]) {
        const fn = graph && typeof graph === 'object' ? (graph as { fn?: unknown }).fn : undefined
        if (typeof fn === 'string') chars += fn.length
      }
    }
    if (kind === 'lesson') chars += plotExpressionChars(page?.objects)
  }
  return chars
}

/** The functions a plot's expressions may call, by how many arguments each takes. */
export const plotFunctionArity = {
  sin: [1], cos: [1], tan: [1], asin: [1], acos: [1], atan: [1], sinh: [1], cosh: [1], tanh: [1],
  exp: [1], log: [1, 2], log10: [1], log2: [1], sqrt: [1], cbrt: [1], abs: [1], floor: [1], ceil: [1], round: [1], sign: [1],
  min: [2], max: [2],
} as const satisfies Record<string, readonly number[]>
export const plotFunctions = Object.keys(plotFunctionArity) as (keyof typeof plotFunctionArity)[]

/** What a plot shows as text: its axis labels, each function as `y = …`, and each point set as its points. */
export function plotText(plot: { xLabel?: string; yLabel?: string; graphs: ({ fn: string } | { points: [number, number][] })[] }) {
  return [
    plot.xLabel, plot.yLabel,
    ...plot.graphs.map(graph => 'fn' in graph ? `y = ${graph.fn}` : graph.points.map(([x, y]) => `(${x}, ${y})`).join(' ')),
  ].filter(Boolean).join('\n')
}
