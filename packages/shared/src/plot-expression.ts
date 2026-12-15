import {
  absDependencies, acosDependencies, addDependencies, asinDependencies, atanDependencies, cbrtDependencies, ceilDependencies,
  cosDependencies, coshDependencies, create, divideDependencies, eDependencies, expDependencies, floorDependencies,
  log10Dependencies, log2Dependencies, logDependencies, maxDependencies, minDependencies, multiplyDependencies,
  parseDependencies, piDependencies, powDependencies, roundDependencies, signDependencies, sinDependencies, sinhDependencies,
  sqrtDependencies, subtractDependencies, tanDependencies, tanhDependencies, unaryMinusDependencies, unaryPlusDependencies,
  type FactoryFunctionMap, type MathNode,
} from 'mathjs/number'
import { z } from 'zod'
import { plotFunctionArity, plotFunctions, plotLimits } from './plot.ts'
import { issueParams } from './schema-issues.ts'

/**
 * A plot's expressions as mathjs reads them (`plot.ts` says what a plot is). mathjs's parser and compiled expressions are
 * closures (no `eval` or `new Function`, so they run under the app's script policy), and only the arithmetic `plot.ts`
 * names is admitted. The board object schema checks every expression here, and the browser draws a plot with
 * function-plot, handing it the compiled closures, never the text. Only what parses or draws a plot imports this module,
 * so the parser stays out of every other page's script.
 */

const plotOperators = new Set(['add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus'])
/** The names an expression may use besides its functions: the variable and two constants. */
const plotSymbols = new Set(['x', 'pi', 'e'])

// mathjs declares its dependency maps as possibly missing entries of one record; each named here exists.
const math = create({
  parseDependencies, addDependencies, subtractDependencies, multiplyDependencies, divideDependencies, powDependencies,
  unaryMinusDependencies, unaryPlusDependencies, piDependencies, eDependencies,
  sinDependencies, cosDependencies, tanDependencies, asinDependencies, acosDependencies, atanDependencies, sinhDependencies,
  coshDependencies, tanhDependencies, expDependencies, logDependencies, log10Dependencies, log2Dependencies, sqrtDependencies,
  cbrtDependencies, absDependencies, floorDependencies, ceilDependencies, roundDependencies, signDependencies,
  minDependencies, maxDependencies,
} as FactoryFunctionMap)

/** Why `node` is not plain arithmetic of `x`, or undefined when every part of it is. */
function unsupported(node: MathNode): string | undefined {
  if (math.isParenthesisNode(node)) return unsupported(node.content)
  if (math.isConstantNode(node)) return typeof node.value === 'number' && Number.isFinite(node.value) ? undefined : 'Use numbers only'
  if (math.isSymbolNode(node)) return plotSymbols.has(node.name) ? undefined : `Use x, pi and e; "${node.name}" is not one of them`
  if (math.isOperatorNode(node)) {
    if (!plotOperators.has(node.fn)) return `"${node.op}" is not an arithmetic operator`
    return node.args.map(unsupported).find(Boolean)
  }
  if (math.isFunctionNode(node)) {
    const name = math.isSymbolNode(node.fn) ? node.fn.name : ''
    const arity: readonly number[] | undefined = plotFunctionArity[name as keyof typeof plotFunctionArity]
    if (!arity) return `Use the functions ${plotFunctions.join(', ')}`
    if (!arity.includes(node.args.length)) return `${name} takes ${arity.join(' or ')} argument${arity.at(-1) === 1 ? '' : 's'}`
    return node.args.map(unsupported).find(Boolean)
  }
  return 'Write arithmetic of x'
}

/** The parsed expression, or why it is not a plot's expression. */
function parsePlotExpression(expression: string): { node: MathNode } | { error: string } {
  let node: MathNode
  try {
    node = math.parse(expression)
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'This is not an expression' }
  }
  const problem = unsupported(node)
  return problem ? { error: problem } : { node }
}

/** A function of `x` as a plot draws it: the expression's value, or NaN where it has none (a gap in the curve). */
export function plotFunction(expression: string): (x: number) => number {
  const parsed = parsePlotExpression(expression)
  if ('error' in parsed) throw new Error(parsed.error)
  const compiled = parsed.node.compile()
  return x => {
    const value: unknown = compiled.evaluate({ x })
    return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN
  }
}

const coordinate = z.number().min(-plotLimits.coordinate).max(plotLimits.coordinate)
/** The ends of an axis, the smaller first. */
const axisRange = z.tuple([coordinate, coordinate])
  .refine(([from, to]) => from < to, { message: 'An axis runs from a smaller to a larger value', params: issueParams('axis_order') })
const expression = z.string().trim().min(1).max(plotLimits.expressionChars).superRefine((value, context) => {
  const parsed = parsePlotExpression(value)
  if ('error' in parsed) context.addIssue({ code: 'custom', message: parsed.error, params: issueParams('plot_expression', { functions: plotFunctions.join(', ') }) })
})
const label = z.string().trim().min(1).max(plotLimits.labelChars)

/** The fields of a plot, given each graph's colour schema (the board's palette). */
export const plotFields = <Color extends z.ZodType>(color: Color) => ({
  /** The range of `x` the plot shows, and of `y` when given; otherwise its functions decide `y`. */
  x: axisRange,
  y: axisRange.optional(),
  xLabel: label.optional(),
  yLabel: label.optional(),
  /** Whether a grid is drawn behind the graphs. */
  grid: z.boolean().default(false),
  graphs: z.array(z.union([
    /** A function of `x`, such as `x^2 - 1` or `sin(2 pi x)`. */
    z.strictObject({ fn: expression, color }),
    /** Points as [x, y] pairs, joined in order by a line when `joined`. */
    z.strictObject({ points: z.array(z.tuple([coordinate, coordinate])).min(1).max(plotLimits.points), color, joined: z.boolean().default(false) }),
  ])).min(1).max(plotLimits.graphs),
})

type PlotGraphs = { x: [number, number]; y?: [number, number]; graphs: ({ fn: string } | { points: [number, number][] })[] }

/**
 * The ranges a plot shows: its own `x`, and its own `y` or else the range of its graphs over `x` (each function sampled,
 * each point), with a margin; a flat or empty range spans one unit each way.
 */
export function plotRanges(plot: PlotGraphs): { x: [number, number]; y: [number, number] } {
  if (plot.y) return { x: plot.x, y: plot.y }
  const [from, to] = plot.x
  const values = plot.graphs.flatMap(graph => {
    if ('points' in graph) return graph.points.filter(([x]) => x >= from && x <= to).map(([, y]) => y)
    const f = plotFunction(graph.fn)
    return Array.from({ length: plotLimits.samples + 1 }, (_, index) => f(from + (to - from) * index / plotLimits.samples))
  }).filter(value => Number.isFinite(value) && Math.abs(value) <= plotLimits.coordinate)
  if (!values.length) return { x: plot.x, y: [-1, 1] }
  // A plot holds up to `graphs` × `points` values, too many to spread into one call's arguments.
  const low = values.reduce((least, value) => Math.min(least, value))
  const high = values.reduce((most, value) => Math.max(most, value))
  const margin = high > low ? (high - low) * plotLimits.margin : 1
  return { x: plot.x, y: [low - margin, high + margin] }
}
