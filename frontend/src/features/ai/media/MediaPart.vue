<script setup lang="ts">
import { computed } from 'vue'
import { aiCapabilities, type AiConfiguration } from '@testready/shared'
import { mediaIcons, mediaLabels } from '@/app/content/mediaLabels'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import MediaEditor from './MediaEditor.vue'
import { mediaWords } from './mediaWords'
import { providerName } from '../names'

/** What the organization's AI can do beyond text, and the one that is open. */
const props = defineProps<{ ai: AiConfiguration; item?: string }>()
const i18n = useI18nStore()
const to = (item = '') => ({ name: 'ai', params: { section: 'media', item } })
const capability = computed(() => aiCapabilities.find(entry => entry === props.item))
const saved = computed(() => new Map(props.ai.media.map(setting => [setting.capability, setting])))
</script>

<template>
  <div v-if="capability" class="grid gap-5">
    <BackLink :to="to()" :label="i18n.t('workspaceAiMedia')" />
    <MediaEditor :key="capability" :ai="ai" :capability="capability" />
  </div>
  <RowList v-else>
    <li v-for="entry in aiCapabilities" :key="entry">
      <ListRow :to="to(entry)">
        <template #media><component :is="mediaIcons[entry]" class="size-5 shrink-0" aria-hidden="true" /></template>
        {{ i18n.t(mediaLabels[entry]) }}
        <template #detail>
          <template v-if="saved.has(entry)">{{ providerName(i18n, saved.get(entry)!.provider) }} · <bdi dir="ltr">{{ saved.get(entry)!.model }}</bdi></template>
          <template v-else>{{ i18n.t('aiMediaOff', { what: i18n.t(mediaWords[entry]) }) }}</template>
        </template>
      </ListRow>
    </li>
  </RowList>
</template>
