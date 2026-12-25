<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { boardObjectText, expressionNames, plotFunction, plotRanges, quantityExpression, type BoardObjectOf, type Quantities } from '@testready/shared'
import type { FunctionPlotDatum, FunctionPlotDatumScope } from 'function-plot'
import { boardToken } from './boardTone'

/**
 * A plot, drawn by function-plot for words of `wordSize` and enlarged to the size of the words around it, so that its
 * numbers, margins and lines grow with the page: each function through the closure the shared contract
 * compiles from its expression (function-plot never reads the text, so nothing is compiled with `eval`), each point set
 * as dots or, joined, as a line, on axes over the plot's ranges, in the board's palette. The plot is a picture: it takes
 * no pointer, so the board or page around it does.
 *
 * On a lesson page its functions may use the page's quantities (`quantities`) and are drawn again as those change, and a
 * point stands where two expressions of them put it. The learner drags such a point when it says so, which sets the
 * controls its axes are named by (`setQuantity`).
 */
const props = defineProps<{ plot: BoardObjectOf<'plot', 'page'> | BoardObjectOf<'plot', 'board'>; quantities?: () => Quantities; setQuantity?: (name: string, value: number) => boolean }>()
/** The size of words the chart is drawn for, in pixels: its margins and the room between its numbers suit them. */
const wordSize = 16
/** The radius of a plotted point, in pixels of the chart. */
const pointRadius = 4
// Leave room for numeric labels when the plot fits inside a conversation.
const tickSpacing = { x: 56, y: 32 }
const host = useTemplateRef<HTMLElement>('host')
const canvas = useTemplateRef<HTMLElement>('canvas')
const { width, height } = useElementSize(host)
let drawing = 0
const built = ref(false)

const live = computed(() => props.plot.graphs.some(graph => 'fn' in graph && expressionNames(graph.fn, true).length > 0))
/** What the curves are drawn with. The chart reads it as it draws. */
let values: Quantities = {}
let redraw: (() => void) | undefined
/** How many times the size it is drawn for the chart is shown. */
const enlarged = ref(1)
/** The plane of the plot in its element's pixels, once drawn: a place for a value of each axis, and back. */
const plane = shallowRef<{ place: (x: number, y: number) => { x: number; y: number }; value: (x: number, y: number) => [number, number] }>()

watch([() => props.plot, width, height], async () => {
  const target = canvas.value
  if (!target) return
  const scale = Math.max(1, parseFloat(getComputedStyle(target).fontSize) / wordSize)
  const size = { width: Math.floor(width.value / scale), height: Math.floor(height.value / scale) }
  if (size.width < 1 || size.height < 1) return
  const current = ++drawing
  // function-plot's own entry point builds a `Chart` from the options; its named export survives the CommonJS interop.
  const { Chart } = await import('function-plot')
  if (current !== drawing) return
  const style = getComputedStyle(target)
  const { x, y } = plotRanges(props.plot)
  values = props.quantities?.() ?? {}
  enlarged.value = scale
  target.replaceChildren()
  const chart = new Chart({
    target, ...size, grid: props.plot.grid, disableZoom: true,
    xAxis: { domain: x, ...props.plot.xLabel && { label: props.plot.xLabel } },
    yAxis: { domain: y, ...props.plot.yLabel && { label: props.plot.yLabel } },
    data: props.plot.graphs.flatMap((graph): FunctionPlotDatum[] => {
      if ('at' in graph) return []
      const color = style.getPropertyValue(boardToken[graph.color]).trim()
      if ('points' in graph) {
        return [{ points: graph.points, fnType: 'points', graphType: graph.joined ? 'polyline' : 'scatter', color, skipTip: true, attr: { r: pointRadius } }]
      }
      const f = plotFunction(graph.fn)
      return [{ fn: (scope: FunctionPlotDatumScope) => f(Number(scope.x), values), graphType: 'polyline', sampler: 'builtIn', color, skipTip: true }]
    }),
  })
  chart.on('before:draw', () => {
    const { xAxis, yAxis, width = 0, height = 0 } = chart.meta
    xAxis?.ticks(Math.max(2, Math.floor(width / tickSpacing.x)))
    yAxis?.ticks(Math.max(2, Math.floor(height / tickSpacing.y)))
  })
  chart.build()
  redraw = () => chart.draw()
  const { width: across = 1, height: down = 1, margin } = chart.meta
  const { left = 0, top = 0 } = margin ?? {}
  plane.value = {
    place: (atX, atY) => ({ x: (left + (atX - x[0]) / (x[1] - x[0]) * across) * scale, y: (top + (y[1] - atY) / (y[1] - y[0]) * down) * scale }),
    value: (atX, atY) => [x[0] + (atX / scale - left) / across * (x[1] - x[0]), y[1] - (atY / scale - top) / down * (y[1] - y[0])],
  }
  built.value = true
}, { immediate: true })

watch(() => live.value ? props.quantities?.() : undefined, now => {
  if (!now) return
  values = now
  redraw?.()
})

/** The points that stand where the page's quantities put them, on the drawn plane. */
const points = computed(() => {
  const on = plane.value
  if (!on) return []
  return props.plot.graphs.flatMap((graph, index) => {
    if (!('at' in graph)) return []
    const now = props.quantities?.() ?? {}
    const [x, y] = graph.at.map(expression => quantityExpression(expression)(now)) as [number, number]
    if (!Number.isFinite(x) || !Number.isFinite(y)) return []
    const place = on.place(x, y)
    return [{ index, names: graph.at, drag: !!graph.drag && !!props.setQuantity, style: { left: `${place.x}px`, top: `${place.y}px`, color: `var(${boardToken[graph.color]})` } }]
  })
})

/** Pulls a point: each axis named by a control alone sets that control. The board may be zoomed, so pixels are of the plot's own size. */
function pull(event: PointerEvent, names: readonly [string, string]) {
  const element = host.value!
  if (!(event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) return
  const box = element.getBoundingClientRect()
  const at = plane.value!.value((event.clientX - box.left) * width.value / box.width, (event.clientY - box.top) * height.value / box.height)
  names.forEach((name, axis) => props.setQuantity?.(name.trim(), at[axis]!))
}
</script>

<template>
  <div ref="host" class="board-plot pointer-events-none relative size-full" :data-drawing="!built || undefined" role="img" :aria-label="boardObjectText(plot)">
    <div class="size-full overflow-hidden"><div ref="canvas" class="origin-top-left" :style="{ transform: `scale(${enlarged})` }" /></div>
    <span v-for="point in points" :key="point.index" class="board-plot-point" :class="{ 'board-plot-handle': point.drag }" :style="point.style"
      @pointerdown.stop.prevent="point.drag && ($event.currentTarget as HTMLElement).setPointerCapture($event.pointerId)"
      @pointermove="point.drag && pull($event, point.names)" @click.stop />
  </div>
</template>

<style scoped>
/* function-plot draws its axes in black; the board's ink reads on the chalkboard and on paper alike. */
.board-plot :deep(svg) { overflow: visible; }
.board-plot :deep(.axis path), .board-plot :deep(.axis line), .board-plot :deep(.origin) { stroke: var(--board-muted); }
/* A curve is what the plot is about, so it stands out from the axes. */
.board-plot :deep(.graph path) { stroke-width: 2.5px; }
.board-plot :deep(text) { fill: var(--board-foreground); font-family: inherit; font-size: 13px; }
.board-plot :deep(.axis .tick line) { stroke-opacity: 0.5; }
.board-plot-point { position: absolute; width: 0.9rem; height: 0.9rem; border-radius: 50%; background: currentColor; transform: translate(-50%, -50%); }
/* A point the learner drags is lit like everything they can take hold of, and wide enough for a finger. */
.board-plot-handle { pointer-events: auto; cursor: grab; touch-action: none; box-shadow: 0 0 0 0.35rem color-mix(in srgb, var(--board-blue) 40%, transparent); }
.board-plot-handle::after { content: ''; position: absolute; inset: -1rem; border-radius: 50%; }
.board-plot-handle:active { cursor: grabbing; }
</style>
