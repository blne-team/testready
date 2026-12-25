import {
  absDependencies, acosDependencies, addDependencies, asinDependencies, atanDependencies, cbrtDependencies, ceilDependencies,
  cosDependencies, coshDependencies, create, divideDependencies, eDependencies, expDependencies, floorDependencies,
  log10Dependencies, log2Dependencies, logDependencies, maxDependencies, minDependencies, multiplyDependencies,
  parseDependencies, piDependencies, powDependencies, roundDependencies, signDependencies, sinDependencies, sinhDependencies,
  sqrtDependencies, subtractDependencies, tanDependencies, tanhDependencies, unaryMinusDependencies, unaryPlusDependencies,
  type FactoryFunctionMap, type MathNode,
} from 'mathjs/number'
import { z } from 'zod'
import { plotFunctionArity, plotFunctions, plotLimits, type PlotGraph } from './plot.ts'
import { issueParams } from '../base/schema-issues.ts'

/**
 * Expressions as mathjs reads them (`plot.ts` says what they may hold): a plot's, and those of the readouts and controls of
 * a lesson page. mathjs's parser and compiled expressions are closures (no `eval` or `new Function`, so they run under the
 * app's script policy), and only the arithmetic `plot.ts` names is admitted. The board object schema checks every
 * expression here, and the browser draws a plot with function-plot, handing it the compiled closures, never the text. Only
 * what parses or evaluates an expression imports this module, so the parser stays out of every other page's script.
 */

const plotOperators = new Set(['add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus'])
/** The names a plot's expression may use besides its functions wherever it is: the variable and two constants. */
const plotSymbols = new Set(['x', 'pi', 'e'])
/** A quantity's name, as an expression on a lesson page may hold it: the id of a control or a readout. */
const quantityName = /^[A-Za-z_]\w*$/

// mathjs declares its dependency maps as possibly missing entries of one record; each named here exists.
const math = create({
  parseDependencies, addDependencies, subtractDependencies, multiplyDependencies, divideDependencies, powDependencies,
  unaryMinusDependencies, unaryPlusDependencies, piDependencies, eDependencies,
  sinDependencies, cosDependencies, tanDependencies, asinDependencies, acosDependencies, atanDependencies, sinhDependencies,
  coshDependencies, tanhDependencies, expDependencies, logDependencies, log10Dependencies, log2Dependencies, sqrtDependencies,
  cbrtDependencies, absDependencies, floorDependencies, ceilDependencies, roundDependencies, signDependencies,
  minDependencies, maxDependencies,
} as FactoryFunctionMap)

/** Why `node` is not plain arithmetic of `x`, and with `named` of quantities by their names, or undefined when every part of it is. */
function unsupported(node: MathNode, named: boolean): string | undefined {
  const within = (part: MathNode) => unsupported(part, named)
  if (math.isParenthesisNode(node)) return within(node.content)
  if (math.isConstantNode(node)) return typeof node.value === 'number' && Number.isFinite(node.value) ? undefined : 'Use numbers only'
  if (math.isSymbolNode(node)) {
    if (plotSymbols.has(node.name) || (named && quantityName.test(node.name))) return
    return named ? `"${node.name}" is not a name: use letters, digits and _` : `Use x, pi and e; "${node.name}" is not one of them`
  }
  if (math.isOperatorNode(node)) {
    if (!plotOperators.has(node.fn)) return `"${node.op}" is not an arithmetic operator`
    return node.args.map(within).find(Boolean)
  }
  if (math.isFunctionNode(node)) {
    const name = math.isSymbolNode(node.fn) ? node.fn.name : ''
    const arity: readonly number[] | undefined = plotFunctionArity[name as keyof typeof plotFunctionArity]
    if (!arity) return `Use the functions ${plotFunctions.join(', ')}`
    if (!arity.includes(node.args.length)) return `${name} takes ${arity.join(' or ')} argument${arity.at(-1) === 1 ? '' : 's'}`
    return node.args.map(within).find(Boolean)
  }
  return 'Write plain arithmetic'
}

/** The parsed expression, or why it is not one. */
function parsePlotExpression(expression: string, named: boolean): { node: MathNode } | { error: string } {
  let node: MathNode
  try {
    node = math.parse(expression)
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'This is not an expression' }
  }
  const problem = unsupported(node, named)
  return problem ? { error: problem } : { node }
}

/** The values of a page's quantities by their names. */
export type Quantities = Readonly<Record<string, number>>
/** An expression of a lesson page as a function of its quantities: its value, or NaN where it has none, such as a division by zero. */
export function quantityExpression(expression: string): (quantities: Quantities) => number {
  const parsed = parsePlotExpression(expression, true)
  if ('error' in parsed) throw new Error(parsed.error)
  const compiled = parsed.node.compile()
  return quantities => {
    const value: unknown = compiled.evaluate({ ...quantities })
    return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN
  }
}
/** A function of `x` as a plot draws it, with the quantities it names: its value, or NaN where it has none (a gap in the curve). */
export function plotFunction(expression: string): (x: number, quantities?: Quantities) => number {
  const value = quantityExpression(expression)
  return (x, quantities) => value({ ...quantities, x })
}

const coordinate = z.number().min(-plotLimits.coordinate).max(plotLimits.coordinate)
/** The ends of an axis, the smaller first. */
const axisRange = z.tuple([coordinate, coordinate])
  .refine(([from, to]) => from < to, { message: 'An axis runs from a smaller to a larger value', params: issueParams('axis_order') })
const expressionField = (named: boolean) => z.string().trim().min(1).max(plotLimits.expressionChars).superRefine((value, context) => {
  const parsed = parsePlotExpression(value, named)
  if ('error' in parsed) context.addIssue({ code: 'custom', message: parsed.error, params: issueParams('plot_expression', { functions: plotFunctions.join(', ') }) })
})
/** An expression that may name the quantities of its page. Whether the page has them is checked with the page. */
export const namedExpression = expressionField(true)
const plainExpression = expressionField(false)
const label = z.string().trim().min(1).max(plotLimits.labelChars)

/** A set of points as [x, y] pairs, joined in order by a line when `joined`. */
const pointSet = <Color extends z.ZodType>(color: Color) =>
  z.strictObject({ points: z.array(z.tuple([coordinate, coordinate])).min(1).max(plotLimits.points), color, joined: z.boolean().default(false) })
/** The fields of a plot beside its graphs. */
const axisFields = {
  /** The range of `x` the plot shows, and of `y` when given; otherwise its functions decide `y`. */
  x: axisRange,
  y: axisRange.optional(),
  xLabel: label.optional(),
  yLabel: label.optional(),
  /** Whether a grid is drawn behind the graphs. */
  grid: z.boolean().default(false),
}
/** The fields of a plot, given each graph's colour schema (the board's palette): functions of `x`, such as `x^2 - 1` or `sin(2 pi x)`, and point sets. */
export const plotFields = <Color extends z.ZodType>(color: Color) => ({
  ...axisFields, graphs: z.array(z.union([z.strictObject({ fn: plainExpression, color }), pointSet(color)])).min(1).max(plotLimits.graphs),
})
/**
 * The fields of a plot on a lesson page, whose functions may name the page's quantities, and which may hold a point `at`
 * the place two expressions give it. The learner drags such a point with `drag`, along each axis whose expression is the
 * name of a control alone.
 */
export const pagePlotFields = <Color extends z.ZodType>(color: Color) => ({
  ...axisFields, graphs: z.array(z.union([
    z.strictObject({ fn: namedExpression, color }), pointSet(color),
    z.strictObject({ at: z.tuple([namedExpression, namedExpression]), color, drag: z.literal(true).optional() }),
  ])).min(1).max(plotLimits.graphs),
})

type PlotGraphs = { x: [number, number]; y?: [number, number]; graphs: PlotGraph[] }

/**
 * The ranges a plot shows: its own `x`, and its own `y` or else the range of its graphs over `x` (each function sampled,
 * each point), with a margin; a flat or empty range spans one unit each way.
 */
export function plotRanges(plot: PlotGraphs): { x: [number, number]; y: [number, number] } {
  if (plot.y) return { x: plot.x, y: plot.y }
  const [from, to] = plot.x
  const values = plot.graphs.flatMap(graph => {
    if ('points' in graph) return graph.points.filter(([x]) => x >= from && x <= to).map(([, y]) => y)
    if ('at' in graph) return []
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
