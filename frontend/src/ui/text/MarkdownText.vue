<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useClipboard } from '@vueuse/core'
import { useI18nStore } from '@/i18n/store'
import { renderInlineMarkdown, renderMarkdown } from './markdown'
import { renderMermaid } from './mermaid'
import { useTheme } from '../theme'

/**
 * Renders AI-authored Markdown (GFM + KaTeX + Mermaid) as sanitized HTML.
 * Use `inline` inside buttons, option rows and other phrasing contexts.
 */
const props = defineProps<{
  text: string
  /** True while a chat reply is still streaming. */
  streaming?: boolean
  /** Inline (span) rendering without block wrappers. */
  inline?: boolean
  tutor?: boolean
  /** TeX macros for its formulas, such as a lesson's. */
  macros?: Record<string, string>
  /** Classes for the tagged parts of its formulas, by part name. */
  parts?: Readonly<Record<string, string>>
}>()

const i18n = useI18nStore()
const rootEl = ref<HTMLElement | null>(null)

const html = computed(() => {
  const labels = {
    copyLabel: i18n.t('mdCopy'),
    tutorImages: props.tutor ? { imageLabel: i18n.t('workspaceTutorImage'), linkLabel: i18n.t('workspaceTutorImageLink') } : undefined,
    macros: props.macros,
    parts: props.parts,
  }
  return props.inline
    ? renderInlineMarkdown(props.text, labels)
    : renderMarkdown(props.text, { ...labels, streaming: props.streaming })
})

const clipboard = useClipboard({ legacy: true })
/** The code block's copy button that copied last, which says Copied while the clipboard reports the copy. */
let copiedButton: HTMLElement | undefined

function settleCopyButton() {
  if (copiedButton) copiedButton.textContent = i18n.t('mdCopy')
  copiedButton = undefined
}
watch(clipboard.copied, copied => { if (!copied) settleCopyButton() })
let diagramGeneration = 0
const { isDark } = useTheme()

/** Mermaid is async and heavy: render only the placeholders added by this pass. */
async function renderDiagrams() {
  const root = rootEl.value
  if (!root) return
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.md-mermaid')).filter(
    (block) => block.dataset.state !== 'ready' && block.dataset.state !== 'pending',
  )
  if (blocks.length === 0) return
  const generation = ++diagramGeneration
  for (const block of blocks) {
    const source = block.dataset.mermaid
    if (!source) continue
    block.dataset.state = 'pending'
    try {
      const svg = await renderMermaid(source)
      if (generation !== diagramGeneration) return
      block.innerHTML = svg
      block.dataset.state = 'ready'
    } catch {
      if (generation !== diagramGeneration) return
      block.dataset.state = 'error'
      block.textContent = ''
      const message = document.createElement('div')
      message.className = 'md-mermaid-error'
      message.textContent = i18n.t('mdDiagramFailed')
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      code.textContent = source
      pre.appendChild(code)
      block.append(message, pre)
    }
  }
}

function scheduleRenderDiagrams() {
  void nextTick(() => {
    void renderDiagrams()
  })
}

function rerenderForTheme() {
  const root = rootEl.value
  if (!root) return
  root.querySelectorAll<HTMLElement>('.md-mermaid').forEach((block) => {
    delete block.dataset.state
    block.textContent = ''
  })
  scheduleRenderDiagrams()
}

async function handleClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (!target) return

  const copyButton = target.closest<HTMLElement>('[data-code-copy]')
  if (copyButton) {
    event.preventDefault()
    event.stopPropagation()
    const code = copyButton.closest('.md-code-block')?.querySelector('code')?.textContent ?? ''
    if (!code) return
    await clipboard.copy(code)
    settleCopyButton()
    copiedButton = copyButton
    copyButton.textContent = i18n.t('commonCopied')
    return
  }

  const anchor = target.closest<HTMLAnchorElement>('a[href]')
  if (!anchor) return
  const href = anchor.getAttribute('href') ?? ''
  if (!/^https?:\/\//i.test(href)) return
  // A link inside an option button must not also pick that option.
  event.stopPropagation()
}

watch(html, scheduleRenderDiagrams, { flush: 'post' })
// Diagrams use Mermaid's light or dark theme, so they render again when the display theme changes.
watch(isDark, rerenderForTheme, { flush: 'post' })

onMounted(scheduleRenderDiagrams)
onBeforeUnmount(() => { diagramGeneration += 1 })
</script>

<template>
  <span v-if="inline" ref="rootEl" class="markdown-body markdown-inline" @click="handleClick" v-html="html" />
  <div v-else ref="rootEl" class="markdown-body" @click="handleClick" v-html="html" />
</template>
