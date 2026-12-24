<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { boardObjectText, plotFunction, plotRanges, type BoardObjectOf } from '@testready/shared'
import type { FunctionPlotDatum, FunctionPlotDatumScope } from 'function-plot'
import { boardToken } from './boardTone'

/**
 * A plot, drawn by function-plot at its element's real size: each function through the closure the shared contract
 * compiles from its expression (function-plot never reads the text, so nothing is compiled with `eval`), each point set
 * as dots or, joined, as a line, on axes over the plot's ranges, in the board's palette. The plot is a picture: it takes
 * no pointer, so the board or page around it does.
 */
const props = defineProps<{ plot: BoardObjectOf<'plot'> }>()
/** The radius of a plotted point, in pixels of the plot. */
const pointRadius = 4
// Leave room for numeric labels when the plot fits inside a conversation.
const tickSpacing = { x: 56, y: 32 }
const host = useTemplateRef<HTMLElement>('host')
const { width, height } = useElementSize(host)
let drawing = 0
const built = ref(false)

watch([() => props.plot, width, height], async () => {
  const target = host.value
  const size = { width: Math.floor(width.value), height: Math.floor(height.value) }
  if (!target || size.width < 1 || size.height < 1) return
  const current = ++drawing
  // function-plot's own entry point builds a `Chart` from the options; its named export survives the CommonJS interop.
  const { Chart } = await import('function-plot')
  if (current !== drawing) return
  const style = getComputedStyle(target)
  const { x, y } = plotRanges(props.plot)
  target.replaceChildren()
  const chart = new Chart({
    target, ...size, grid: props.plot.grid, disableZoom: true,
    xAxis: { domain: x, ...props.plot.xLabel && { label: props.plot.xLabel } },
    yAxis: { domain: y, ...props.plot.yLabel && { label: props.plot.yLabel } },
    data: props.plot.graphs.map(graph => {
      const color = style.getPropertyValue(boardToken[graph.color]).trim()
      if ('points' in graph) {
        return { points: graph.points, fnType: 'points', graphType: graph.joined ? 'polyline' : 'scatter', color, skipTip: true, attr: { r: pointRadius } }
      }
      const f = plotFunction(graph.fn)
      return { fn: (scope: FunctionPlotDatumScope) => f(Number(scope.x)), graphType: 'polyline', sampler: 'builtIn', color, skipTip: true }
    }) satisfies FunctionPlotDatum[],
  })
  chart.on('before:draw', () => {
    const { xAxis, yAxis, width = 0, height = 0 } = chart.meta
    xAxis?.ticks(Math.max(2, Math.floor(width / tickSpacing.x)))
    yAxis?.ticks(Math.max(2, Math.floor(height / tickSpacing.y)))
  })
  chart.build()
  built.value = true
}, { immediate: true })
</script>

<template>
  <div ref="host" class="board-plot pointer-events-none size-full overflow-hidden" :data-drawing="!built || undefined" role="img" :aria-label="boardObjectText(plot)" />
</template>

<style scoped>
/* function-plot draws its axes in black; the board's ink reads on the chalkboard and on paper alike. */
.board-plot :deep(svg) { overflow: visible; }
.board-plot :deep(.axis path), .board-plot :deep(.axis line), .board-plot :deep(.origin) { stroke: var(--board-muted); }
.board-plot :deep(text) { fill: var(--board-foreground); font-family: inherit; font-size: max(0.8em, 0.8125rem); }
.board-plot :deep(.axis .tick line) { stroke-opacity: 0.35; }
</style>
