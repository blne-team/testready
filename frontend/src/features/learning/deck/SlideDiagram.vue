<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { SlideDiagram } from '@testready/shared'
import MarkdownText from '@/ui/MarkdownText.vue'
import { useI18nStore } from '@/i18n/store'
import { renderMermaid } from '@/ui/mermaid'
import { useTheme } from '@/ui/theme'

const props = defineProps<{ diagram: SlideDiagram }>()
const i18n = useI18nStore()
const { isDark, accent } = useTheme()
const svg = ref('')
const failed = ref(false)
const shapes = { box: ['[', ']'], round: ['(', ')'], decision: ['{', '}'] }
/** A Mermaid label: characters outside letters, digits and plain punctuation become entities; an empty label keeps its box. */
const label = (text: string) => text.replace(/[^\p{L}\p{N}\p{M} .,-]/gu, char => `#${char.codePointAt(0)};`) || '#160;'
/** Spacing and label wrapping for a diagram that has to read at slide size. */
const layout = JSON.stringify({ flowchart: { nodeSpacing: 30, rankSpacing: 40, padding: 12, wrappingWidth: 150, curve: 'basis' }, themeVariables: { fontSize: '22px' } })
/** A diagram fills its panel, growing at most this much past its drawn size so a small one does not turn into a poster. */
const maxGrowth = 1.5
const grown = computed(() => {
  const [, , width, height] = /viewBox="([\d.\s-]+)"/.exec(svg.value)?.[1]?.trim().split(/\s+/).map(Number) ?? []
  return { width: `${(width ?? 0) * maxGrowth}px`, height: `${(height ?? 0) * maxGrowth}px` }
})

const source = computed(() => {
  const nodes = new Map(props.diagram.nodes.map((node, index) => [node.id, `node${index}`]))
  return [
    `%%{init: ${layout}}%%`,
    `flowchart ${props.diagram.direction === 'across' ? 'LR' : 'TB'}`,
    ...props.diagram.nodes.map((node, index) => {
      const [open, close] = shapes[node.shape]
      return `node${index}${open}"${label(node.label)}"${close}`
    }),
    ...props.diagram.edges.flatMap(edge => {
      const from = nodes.get(edge.from)
      const to = nodes.get(edge.to)
      return from && to ? [`${from} -->${edge.label ? `|"${label(edge.label)}"|` : ''} ${to}`] : []
    }),
  ].join('\n')
})
watch([source, isDark, accent], async ([diagram], _, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  failed.value = false
  try {
    const rendered = await renderMermaid(diagram)
    if (current) svg.value = rendered
  } catch {
    if (current) { svg.value = ''; failed.value = true }
  }
}, { immediate: true })
</script>

<template>
  <div class="slide-diagram" dir="ltr">
    <div v-if="svg" class="slide-diagram-art" aria-hidden="true" v-html="svg" />
    <p v-if="failed" role="status">{{ i18n.t('mdDiagramFailed') }}</p>
    <ul class="sr-only" v-bind="i18n.content">
      <li v-for="node in diagram.nodes" :key="node.id"><MarkdownText inline :text="node.label" /></li>
      <li v-for="(edge, index) in diagram.edges" :key="index">
        {{ diagram.nodes.find(node => node.id === edge.from)?.label }} → {{ diagram.nodes.find(node => node.id === edge.to)?.label }} {{ edge.label }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.slide-diagram, .slide-diagram-art { display: grid; place-items: center; width: 100%; height: 100%; min-height: 0; }
.slide-diagram-art :deep(svg) { display: block; width: 100%; height: 100%; max-width: v-bind('grown.width') !important; max-height: v-bind('grown.height'); }
.slide-diagram-art :deep(.node :is(rect, polygon, path, circle)) { fill: var(--background) !important; stroke: var(--primary) !important; stroke-width: 2px !important; }
.slide-diagram-art :deep(.nodeLabel), .slide-diagram-art :deep(.edgeLabel), .slide-diagram-art :deep(.edgeLabel p) { color: var(--foreground) !important; }
.slide-diagram-art :deep(.edgeLabel), .slide-diagram-art :deep(.labelBkg), .slide-diagram-art :deep(.edgeLabel p) { background-color: var(--slide-tint) !important; }
.slide-diagram-art :deep(.flowchart-link) { stroke: var(--muted-foreground) !important; stroke-width: 2px !important; }
.slide-diagram-art :deep(marker path) { fill: var(--muted-foreground) !important; stroke: var(--muted-foreground) !important; }
</style>
