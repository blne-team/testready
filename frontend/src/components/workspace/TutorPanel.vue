<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowsPointingInIcon, ArrowsPointingOutIcon, ArrowDownIcon, SparklesIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { useI18nStore } from '@/stores/i18n'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ id: string; open: boolean; dock?: boolean; title?: string }>()
const emit = defineEmits<{ close: [] }>()
const i18n = useI18nStore()
const panel = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
const transcript = ref<HTMLElement>()
const layout = window.matchMedia('(width < 1024px)')
const compact = ref(layout.matches)
const expanded = ref(false)
const away = ref(false)
const viewport = window.visualViewport
let modal = false
let position = { top: 0, atEnd: true }
let savedScroll: typeof position | undefined

function syncViewport() {
  if (!panel.value || !compact.value || !props.open || !viewport) return
  panel.value.style.setProperty('--tutor-viewport-height', `${viewport.height}px`)
  panel.value.style.setProperty('--tutor-viewport-top', `${viewport.offsetTop}px`)
}

function syncLayout() {
  if (compact.value === layout.matches) return
  saveScroll()
  compact.value = layout.matches
}

function saveScroll() {
  if (panel.value?.open) savedScroll = position
}

onMounted(() => {
  syncLayout()
  layout.addEventListener('change', syncLayout)
  viewport?.addEventListener('resize', syncViewport)
  viewport?.addEventListener('scroll', syncViewport)
})

onUnmounted(() => {
  layout.removeEventListener('change', syncLayout)
  viewport?.removeEventListener('resize', syncViewport)
  viewport?.removeEventListener('scroll', syncViewport)
})

watch([() => props.open, compact, panel], ([open, mobile, element]) => {
  if (!element) return
  if (element.open && (!open || modal !== mobile)) {
    if (!open) saveScroll()
    element.close()
  }
  if (!open || element.open) return
  modal = mobile
  syncViewport()
  if (mobile) element.showModal()
  else element.show()
  heading.value?.focus({ preventScroll: true })
  if (!mobile && !props.dock) element.scrollIntoView({ block: 'nearest' })
  const log = transcript.value
  if (log && savedScroll) log.scrollTop = savedScroll.atEnd ? log.scrollHeight : savedScroll.top
  savedScroll = undefined
  updateScroll()
}, { flush: 'post' })

function updateScroll() {
  const log = transcript.value
  if (!panel.value?.open || !log) return
  const remaining = log.scrollHeight - log.scrollTop - log.clientHeight
  position = { top: log.scrollTop, atEnd: remaining <= 1 }
  away.value = remaining > 48
}

async function jumpToLatest() {
  await nextTick()
  const log = transcript.value
  if (log) log.scrollTop = log.scrollHeight
  updateScroll()
}

async function revealReply() {
  const keepPosition = away.value
  await nextTick()
  const log = transcript.value
  if (!log) return
  if (!keepPosition) {
    const reply = log.querySelectorAll('[data-tutor-reply]')
    const latest = reply.item(reply.length - 1)
    if (latest) {
      const inset = Number.parseFloat(getComputedStyle(log).paddingBlockStart)
      log.scrollTop += latest.getBoundingClientRect().top - log.getBoundingClientRect().top - inset
    }
  }
  updateScroll()
}

defineExpose({ compact, transcript, jumpToLatest, revealReply })
</script>

<template>
  <dialog :id="id" ref="panel" v-bind="$attrs" class="tutor-panel"
    :class="{ 'tutor-dock': dock, 'tutor-expanded': expanded, 'tutor-compact': compact }"
    :aria-labelledby="`${id}-title`" :aria-modal="compact ? true : undefined"
    @cancel.prevent="emit('close')" @keydown.esc.stop.prevent="emit('close')">
    <header class="tutor-header">
      <SparklesIcon class="size-5 shrink-0 text-[rgb(var(--md-primary))]" aria-hidden="true" />
      <h2 :id="`${id}-title`" ref="heading" tabindex="-1" dir="auto">{{ title ?? i18n.t('workspaceTutorTitle') }}</h2>
      <slot name="actions" />
      <button v-if="dock && !compact" type="button" class="tutor-icon"
        :aria-label="i18n.t(expanded ? 'workspaceTutorCollapse' : 'workspaceTutorExpand')" @click="expanded = !expanded">
        <ArrowsPointingInIcon v-if="expanded" class="size-5" aria-hidden="true" />
        <ArrowsPointingOutIcon v-else class="size-5" aria-hidden="true" />
      </button>
      <button type="button" class="tutor-icon" :aria-label="i18n.t('workspaceTutorClose')" @click="emit('close')">
        <XMarkIcon class="size-5" aria-hidden="true" />
      </button>
    </header>
    <div class="tutor-body">
      <div ref="transcript" class="tutor-transcript" role="log" tabindex="0"
        :aria-label="i18n.t('workspaceTutorConversation')" @scroll.passive="updateScroll">
        <slot />
      </div>
      <button v-if="away" class="btn-tonal tutor-jump" type="button" @click="jumpToLatest">
        <ArrowDownIcon class="size-4" aria-hidden="true" />{{ i18n.t('workspaceTutorLatest') }}
      </button>
    </div>
    <slot name="footer" />
  </dialog>
</template>

<style>
.hosted-tutor-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.25rem;
}
.hosted-tutor-layout:has(> .tutor-panel[open]:not(.tutor-compact)) {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  align-items: start;
  gap: 1.5rem;
}
.tutor-panel {
  --tutor-gutter: clamp(.875rem, 2vw, 1.5rem);
  position: sticky;
  inset: auto;
  inset-block-start: 4.5rem;
  width: 100%;
  max-width: none;
  height: clamp(20rem, calc(100dvh - 6rem), 54rem);
  max-height: none;
  margin: 0;
  padding: 0;
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-width: 0;
  scroll-margin-block: 4.5rem 1.5rem;
  overflow: hidden;
  border: 1px solid rgb(var(--md-outline-variant));
  border-radius: 1rem;
  background: rgb(var(--md-surface-container-lowest));
  color: rgb(var(--md-on-surface));
}
.tutor-panel[open] { display: grid; }
.tutor-panel:not([open]) { display: none; }
@media (prefers-reduced-motion: no-preference) {
  .tutor-panel[open] { animation: tutor-appear 160ms ease-out; }
  @keyframes tutor-appear {
    from { opacity: .65; }
  }
}
.tutor-dock {
  position: absolute;
  z-index: 2;
  inset-block: .7rem;
  inset-inline-end: .7rem;
  width: min(30rem, calc(100% - 1.4rem));
  height: auto;
  max-height: min(49rem, calc(100% - 1.4rem));
}
.tutor-expanded { width: min(46rem, 60%); }
.tutor-compact {
  position: fixed;
  inset: var(--tutor-viewport-top, 0px) 0 auto;
  width: 100%;
  height: var(--tutor-viewport-height, 100dvh);
  max-height: var(--tutor-viewport-height, 100dvh);
  border: 0;
  border-radius: 0;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  overscroll-behavior: contain;
}
.tutor-compact::backdrop { background: rgb(var(--md-surface)); }
.tutor-header {
  display: flex;
  align-items: center;
  gap: .5rem;
  min-height: 3.5rem;
  padding: .25rem .5rem .25rem var(--tutor-gutter);
  border-block-end: 1px solid rgb(var(--md-outline-variant));
  background: rgb(var(--md-surface-container-low));
}
.tutor-header h2 { flex: 1; font-size: 1.05rem; font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
.tutor-header h2:focus-visible { outline-offset: 2px; }
.tutor-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: 50%;
  color: rgb(var(--md-on-surface-variant));
}
.tutor-icon:hover { background: rgb(var(--md-surface-container-high)); }
.tutor-body { position: relative; display: grid; grid-template-rows: minmax(0, 1fr); min-height: 0; }
.tutor-transcript {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
  padding: var(--tutor-gutter);
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-color: rgb(var(--md-outline-variant)) transparent;
}
.tutor-transcript > * { flex: none; }
.tutor-jump {
  position: absolute;
  inset-inline-end: var(--tutor-gutter);
  inset-block-end: .45rem;
  gap: .3rem;
  font-size: .8rem;
}
.tutor-turn { display: grid; gap: .75rem; min-width: 0; }
.tutor-question {
  justify-self: end;
  align-self: end;
  max-inline-size: min(90%, 52ch);
  padding: .6rem .8rem;
  border-radius: .85rem;
  border-end-end-radius: .25rem;
  background: rgb(var(--md-primary-container));
  color: rgb(var(--md-on-primary-container));
  font-size: .9375rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.tutor-reply { min-width: 0; max-inline-size: 72ch; line-height: 1.6; overflow-wrap: anywhere; }
.tutor-meta { font-size: .825rem; color: rgb(var(--md-on-surface-variant)); }
.tutor-panel :focus-visible { outline: 2px solid rgb(var(--md-primary)); outline-offset: -2px; }
</style>
