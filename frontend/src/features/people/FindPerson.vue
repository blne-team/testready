<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { refDebounced } from '@vueuse/core'
import { Plus } from '@lucide/vue'
import { peopleLimits, type Member } from '@testready/shared'
import { usePagedList } from '@/app/paging'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Input } from '@/ui/components/input'
import { peopleApi } from './api'

/** Finds someone by name or email and picks them; those already there are left out. */
const props = defineProps<{ label: string; without: readonly string[]; disabled?: boolean }>()
const emit = defineEmits<{ pick: [person: Member] }>()
const i18n = useI18nStore()
const id = useId()
const searchPauseMs = 250
const query = ref('')
const search = refDebounced(computed(() => query.value.trim()), searchPauseMs)
const found = usePagedList('items', (cursor, signal) => peopleApi.members(search.value, null, cursor, signal))
watch(search, term => {
  found.task.cancel()
  if (term) void found.load()
})
const offered = computed(() => found.rows.value?.filter(person => !props.without.includes(person.id)) ?? [])
</script>

<template>
  <div class="grid gap-2">
    <label :for="id" class="text-sm font-medium">{{ label }}</label>
    <Input :id="id" v-model="query" type="search" autocomplete="off" :maxlength="peopleLimits.accountSearch" :placeholder="i18n.t('peopleSearch')" />
    <WorkspaceNotice v-if="found.task.message.value" tone="error" :text="i18n.t(found.task.message.value)" />
    <template v-else-if="search && found.rows.value">
      <ul v-if="offered.length" class="grid max-h-60 gap-1 overflow-y-auto rounded-lg border p-1">
        <li v-for="person in offered" :key="person.id">
          <Button type="button" variant="ghost" class="h-auto min-h-11 w-full justify-start text-start whitespace-normal" :disabled="disabled" @click="emit('pick', person)">
            <Plus aria-hidden="true" /><span class="grid min-w-0"><span class="wrap-anywhere"><bdi>{{ person.name }}</bdi></span><span v-if="person.email" class="truncate text-sm font-normal text-muted-foreground" dir="ltr">{{ person.email }}</span></span>
          </Button>
        </li>
      </ul>
      <p v-else class="text-sm text-muted-foreground" role="status">{{ i18n.t('peopleNone') }}</p>
    </template>
  </div>
</template>
