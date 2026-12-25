<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ChevronDown, Plus, Search } from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { MaterialSection } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ListRow from '@/ui/lists/ListRow.vue'
import { materialLanguage } from '@/ui/text/materialLanguage'
import PageSection from '@/ui/page/PageSection.vue'
import RowList from '@/ui/lists/RowList.vue'
import { Button } from '@/ui/components/button'
import { FieldError } from '@/ui/components/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/ui/components/input-group'
import { putBack } from '../records/putBack'
import { newSection } from './api'
import SectionEditor from './SectionEditor.vue'

/**
 * A material's text by its sections: each with its place in the document and how it begins, so that what was read wrongly
 * shows as one reads down, and opening where it stands to be corrected. A long document has a search.
 */
const props = defineProps<{ locked: boolean; submitted: boolean; originalAt: (section: MaterialSection) => string | undefined }>()
const sections = defineModel<MaterialSection[]>({ required: true })
const i18n = useI18nStore()
const id = useId()

/** How many sections are listed at first, and more each time they are asked for: a book has a thousand. */
const step = 25
/** How much of a section says how it begins: what two lines hold. */
const beginning = 240
const limit = ref(step)
const words = ref('')
/** The section open below its row, by its id. */
const open = ref<string | null>(null)
watch(words, () => { limit.value = step })

const found = computed(() => {
  const sought = words.value.trim().toLocaleLowerCase()
  const all = sections.value.map((section, index) => ({ section, index }))
  // The open one stays, also when a correction takes the words sought out of it.
  return sought ? all.filter(({ section: { id: own, locator, text } }) => own === open.value || locator.toLocaleLowerCase().includes(sought) || text.toLocaleLowerCase().includes(sought)) : all
})
const shown = computed(() => found.value.slice(0, limit.value))
const empty = computed(() => sections.value.filter(({ text }) => !text.trim()))
const nameOf = ({ locator }: MaterialSection, index: number) => locator.trim() || i18n.t('materialSectionNumber', { n: i18n.n(index + 1) })
const rowId = (section: string) => `${id}-${section}`

/** Takes `out` sections from place `at` and puts others there. */
function change(at: number, out: number, ...into: MaterialSection[]) {
  const next = [...sections.value]
  next.splice(at, out, ...into)
  sections.value = next
}
/** Opens a section wherever it is in the list, and brings it into view. */
async function reveal(section: string) {
  words.value = ''
  await nextTick()
  limit.value = Math.max(limit.value, sections.value.findIndex(entry => entry.id === section) + 1)
  open.value = section
  await nextTick()
  document.getElementById(rowId(section))?.scrollIntoView({ block: 'nearest' })
}
function add(at: number) {
  const section = newSection()
  change(at, 0, section)
  void reveal(section.id)
}
function remove(section: MaterialSection, index: number) {
  change(index, 1)
  open.value = null
  toast.success(i18n.t('teachSectionRemoved', { name: nameOf(section, index) }), {
    action: { label: i18n.t('commonUndo'), onClick() { sections.value = putBack(sections.value, index, section) } },
  })
}
</script>

<template>
  <PageSection>
    <template #title>{{ i18n.t('materialContent') }}</template>
    <template #actions><span class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('teachSectionCount', { n: i18n.n(sections.length) }, sections.length) }}</span></template>
    <p v-if="!locked" class="max-w-prose text-sm text-muted-foreground">{{ i18n.t('teachSectionsHint') }}</p>
    <div v-if="props.submitted && empty.length" class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <FieldError>{{ i18n.t('teachSectionsEmpty', { n: i18n.n(empty.length) }, empty.length) }}</FieldError>
      <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" @click="reveal(empty[0]!.id)">{{ i18n.t('teachSectionShow') }}</Button>
    </div>
    <InputGroup v-if="sections.length > step" class="pointer-coarse:h-11">
      <InputGroupInput v-model="words" type="search" :aria-label="i18n.t('teachSectionsFind')" :placeholder="i18n.t('teachSectionsFind')" @keydown.enter.prevent />
      <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
    </InputGroup>
    <RowList v-if="shown.length">
      <li v-for="{ section, index } in shown" :id="rowId(section.id)" :key="section.id" class="scroll-my-24">
        <ListRow action :aria-expanded="open === section.id" @choose="open = open === section.id ? null : section.id">
          <bdi>{{ nameOf(section, index) }}</bdi>
          <template v-if="open !== section.id" #detail>
            <span v-if="section.text.trim()" class="line-clamp-2" v-bind="materialLanguage(false)">{{ section.text.slice(0, beginning) }}</span>
            <span v-else class="text-destructive">{{ i18n.t('teachSectionNoText') }}</span>
          </template>
          <template #end><ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-strong" :class="open === section.id && 'rotate-180'" aria-hidden="true" /></template>
        </ListRow>
        <SectionEditor v-if="open === section.id" v-model="sections[index]!" :locked="locked" :submitted="submitted" :original="originalAt(section)" @add="add(index + 1)" @remove="remove(section, index)" />
      </li>
    </RowList>
    <p v-else class="rounded-xl border border-dashed p-5 text-sm text-muted-foreground" role="status">{{ i18n.t(words.trim() ? 'teachSectionsNone' : 'teachSectionNoText') }}</p>
    <div class="flex flex-wrap gap-2">
      <Button v-if="found.length > shown.length" type="button" variant="outline" class="pointer-coarse:h-11" @click="limit += step">{{ i18n.t('savedMore') }}</Button>
      <Button v-if="!locked" type="button" variant="outline" class="pointer-coarse:h-11" @click="add(sections.length)"><Plus aria-hidden="true" />{{ i18n.t('materialAddSection') }}</Button>
    </div>
  </PageSection>
</template>
