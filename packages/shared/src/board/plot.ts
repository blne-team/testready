/**
 * A plot (design/learning.md §5.3): functions of `x` drawn over a range, and sets of points, on one pair of axes. Only
 * plain arithmetic is admitted in its expressions: numbers, `x`, `pi` and `e`, the operators `+ - * / ^`, brackets, and the
 * functions in `plotFunctions`. On a lesson page an expression may also name the page's quantities (`expressionNames`):
 * a control's value in its range, and what a readout computes. This module holds a plot's bounds and the vocabulary of
 * expressions; `plot-expression.ts` reads and checks them with mathjs, so only what parses or evaluates one loads the parser.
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
 * The characters of the expressions among `objects`, as a request carries them before they are read (any value): those of
 * plots, readouts and what controls compute, a taught page's among them. It is what reading them costs, bounded by
 * `plotLimits.saveExpressionChars`.
 */
export function plotExpressionChars(objects: unknown): number {
  if (!Array.isArray(objects)) return 0
  const length = (value: unknown) => typeof value === 'string' ? value.length : 0
  const sum = (values: unknown, of: (value: Record<string, unknown>) => number) => !Array.isArray(values) ? 0
    : (values as unknown[]).reduce((total: number, value) => total + (value && typeof value === 'object' ? of(value as Record<string, unknown>) : 0), 0)
  return sum(objects, ({ kind, graphs, value, computed, page }) => {
    switch (kind) {
      case 'plot': return sum(graphs, ({ fn, at }) => length(fn) + (Array.isArray(at) ? length(at[0]) + length(at[1]) : 0))
      case 'readout': return length(value)
      case 'control': return sum(computed, link => length(link.value))
      case 'lesson': return plotExpressionChars((page as { objects?: unknown } | null | undefined)?.objects)
      default: return 0
    }
  })
}

/** The functions a plot's expressions may call, by how many arguments each takes. */
export const plotFunctionArity = {
  sin: [1], cos: [1], tan: [1], asin: [1], acos: [1], atan: [1], sinh: [1], cosh: [1], tanh: [1],
  exp: [1], log: [1, 2], log10: [1], log2: [1], sqrt: [1], cbrt: [1], abs: [1], floor: [1], ceil: [1], round: [1], sign: [1],
  min: [2], max: [2],
} as const satisfies Record<string, readonly number[]>
export const plotFunctions = Object.keys(plotFunctionArity) as (keyof typeof plotFunctionArity)[]

/** Numbers, which may end in an exponent, and names, as an expression holds them. */
const expressionTokens = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*/g
const ownNames: ReadonlySet<string> = new Set(['pi', 'e', ...plotFunctions])
/** The quantities a valid expression names, each once: every name in it but the functions, the two constants and, in a plot's function, `x`. */
export const expressionNames = (expression: string, ofX = false) =>
  [...new Set(expression.match(expressionTokens) ?? [])].filter(token => /^[A-Za-z_]/.test(token) && !ownNames.has(token) && !(ofX && token === 'x'))

/** A graph of a plot: a function of `x`, a set of points, or on a lesson page one point where two expressions put it. */
export type PlotGraph = { fn: string } | { points: [number, number][] } | { at: [string, string] }

/** What a plot shows as text: its axis labels, each function as `y = …`, each point set as its points, and where a moving point is. */
export function plotText(plot: { xLabel?: string; yLabel?: string; graphs: PlotGraph[] }) {
  return [
    plot.xLabel, plot.yLabel,
    ...plot.graphs.map(graph => 'fn' in graph ? `y = ${graph.fn}` : 'at' in graph ? `(${graph.at.join(', ')})` : graph.points.map(([x, y]) => `(${x}, ${y})`).join(' ')),
  ].filter(Boolean).join('\n')
}
