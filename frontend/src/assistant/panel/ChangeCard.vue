<script setup lang="ts">
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { Check, CircleDashed, Undo2, X } from '@lucide/vue'
import type { AssistantChange, AssistantItemKind } from '@testready/shared'
import { placeWords, useRoleNames } from '@/app/access/accessWords'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { useAssistant } from '../useAssistant'

/**
 * One thing the assistant did, or would do. A draft is done, with Undo while nobody has touched it since. What others would
 * see says exactly what will happen, and the person carries it out here or turns it down.
 */
const props = defineProps<{ change: AssistantChange }>()
const i18n = useI18nStore()
const assistant = useAssistant()
const { nameOf } = useRoleNames()
const save = (how: 'undo' | 'press' | 'decline') => assistant.settle({ changes: [props.change], how })
const message = computed(() => assistant.refused([props.change], false))

const words = {
  created: 'changeCreated', changed: 'changeChanged', published: 'changePublished', withdrew: 'changeWithdrew', gave_role: 'changeGaveRole', took_role: 'changeTookRole', opened: 'changeOpened', closed: 'changeClosed',
  follows: 'changeFollows', refused: 'changeRefused', group_created: 'changeGroupCreated', group_renamed: 'changeGroupRenamed', group_added: 'changeGroupAdded', group_removed: 'changeGroupRemoved', settings_saved: 'changeSettings',
} as const satisfies Record<AssistantChange['act'], TextKey>
const sections: Record<string, TextKey> = { languages: 'siteLanguagesTitle', registration: 'settingsJoining', limits: 'siteLimitsTitle', retention: 'dataRetentionTitle', subjects: 'settingsSubjects' }
const pages: Partial<Record<AssistantItemKind, (id: string) => RouteLocationRaw>> = {
  course: courseId => ({ name: 'teach-course', params: { courseId } }), learning: learningId => ({ name: 'teach-learning', params: { learningId } }), lecture: lectureId => ({ name: 'teach-lecture', params: { lectureId } }),
  practice_set: setId => ({ name: 'teach-set', params: { setId } }), exam: examId => ({ name: 'teach-exam', params: { examId } }), material: materialId => ({ name: 'teach-material', params: { materialId } }),
  group: groupId => ({ name: 'groups', params: { groupId } }), person: memberId => ({ name: 'people', params: { memberId } }),
}
const name = computed(() => props.change.names)
const page = computed(() => props.change.item && props.change.state !== 'undone' ? pages[props.change.item.kind]?.(props.change.item.id) : undefined)
const kinds: Partial<Record<AssistantItemKind, TextKey>> = {
  course: placeWords.collection, learning: placeWords.learning, module: placeWords.module, lecture: placeWords.lecture, practice_set: placeWords.set, exam: placeWords.exam, material: placeWords.material,
}
/** What kind of thing was made or changed, which its name alone may not say. */
const kind = computed(() => props.change.act === 'created' || props.change.act === 'changed' ? kinds[props.change.item!.kind] : undefined)
/** What became of it, when its card does not show that by itself: a draft that is there says so with its Undo. */
const outcome = computed((): TextKey | null => props.change.state === 'undone' ? 'changeUndone' : props.change.state === 'declined' ? 'changeDeclined' : props.change.state === 'done' && !props.change.undo ? 'changeDone' : null)
const title = computed(() => props.change.act === 'settings_saved' ? i18n.t(sections[name.value.section!]!) : name.value.item)

/** What differs between two values of a settings section, a line for each. */
function differing(before: unknown, after: unknown, path = ''): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return []
  const said = (value: unknown): string => Array.isArray(value) ? value.map(said).join(', ') : value && typeof value === 'object' && 'name' in value ? String(value.name) : String(value ?? '–')
  if ([before, after].some(value => value === null || typeof value !== 'object' || Array.isArray(value))) return [`${path && `${path}: `}${said(before) || '–'} → ${said(after) || '–'}`]
  return Object.keys(after as object).flatMap(key => differing((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], path ? `${path}.${key}` : key))
}
const details = computed(() => props.change.act === 'settings_saved' ? differing(JSON.parse(name.value.before!), JSON.parse(name.value.item)) : name.value.parts ?? [])
</script>

<template>
  <div class="grid gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm" :class="change.state === 'waiting' && 'border-primary bg-primary/5'">
    <div class="flex gap-2.5" :class="name.who || details.length || outcome ? 'items-start' : 'items-center'">
      <component :is="change.state === 'waiting' ? CircleDashed : change.state === 'done' ? Check : change.state === 'undone' ? Undo2 : X" class="size-4 shrink-0" :class="change.state === 'waiting' || change.state === 'done' ? 'text-primary' : 'text-muted-foreground'" aria-hidden="true" />
      <div class="grid min-w-0 flex-1 gap-0.5" :class="(change.state === 'undone' || change.state === 'declined') && 'text-muted-foreground'">
        <p class="wrap-anywhere">
          <span class="text-muted-foreground">{{ i18n.t(words[change.act]) }}</span>{{ ' ' }}<RouterLink v-if="page" :to="page" class="font-medium underline-offset-4 hover:underline"><bdi>{{ title }}</bdi></RouterLink><bdi v-else class="font-medium">{{ title }}</bdi>
          <span v-if="kind" class="text-muted-foreground"> · {{ i18n.t(kind) }}</span>
        </p>
        <p v-if="name.who || name.role" class="wrap-anywhere"><bdi>{{ name.who }}</bdi><template v-if="name.role"> · {{ nameOf(name.role.id, name.role.name) }}</template><template v-if="name.until"> · {{ i18n.t('changeUntil', { date: i18n.d(name.until, 'date') }) }}</template></p>
        <ul v-if="details.length" class="grid gap-0.5"><li v-for="detail in details" :key="detail" class="wrap-anywhere"><bdi>{{ detail }}</bdi></li></ul>
        <p v-if="outcome">{{ i18n.t(outcome) }}</p>
      </div>
      <Button v-if="change.undo" type="button" variant="ghost" size="sm" class="-my-1 -me-1.5 shrink-0 pointer-coarse:h-11" :disabled="assistant.busy" :aria-label="`${i18n.t('commonUndo')} · ${title}`" @click="save('undo')">{{ i18n.t('commonUndo') }}</Button>
    </div>
    <div v-if="change.state === 'waiting'" class="flex flex-wrap gap-2 ps-6.5">
      <Button type="button" size="sm" class="pointer-coarse:h-11" :disabled="assistant.busy" :aria-label="`${i18n.t('changePress')} · ${title}`" @click="save('press')">{{ i18n.t('changePress') }}</Button>
      <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="assistant.busy" :aria-label="`${i18n.t('changeDecline')} · ${title}`" @click="save('decline')">{{ i18n.t('changeDecline') }}</Button>
    </div>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
  </div>
</template>
