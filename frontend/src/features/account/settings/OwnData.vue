<script setup lang="ts">
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { Download } from '@lucide/vue'
import { readWhole } from '@/app/requests/paging'
import { useSession } from '@/app/access/session'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { downloadFile } from '@/ui/documents/download'
import ListRow from '@/ui/lists/ListRow.vue'
import PageSection from '@/ui/page/PageSection.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { accountApi } from '../api'

/** The person's own data, which belongs to them in each organization they are in, to take away as a file. */
const i18n = useI18nStore()
const session = useSession()
const { busy, message, run } = useRequestTask()
const reading = ref<string>()
type Organization = (typeof session.memberships)[number]['organization']
function download({ id, slug }: Organization) {
  reading.value = id
  void run(async signal => {
    const { rows } = await readWhole((cursor, abort) => accountApi.ownData(id, cursor, abort), page => ({ rows: page.records }), signal)
    if (signal.aborted) return
    downloadFile(`testready-${slug}.json`, new Blob([JSON.stringify({ organization: slug, madeAt: new Date().toISOString(), records: rows }, null, 1)], { type: 'application/json' }))
    toast.success(i18n.t('settingsDownloaded'))
  }, 'accountExportError')
}
</script>

<template>
  <PageSection v-if="session.memberships.length" id="own-data" class="scroll-mt-[calc(var(--site-header-height)+1rem)]" :title="i18n.t('settingsPrivacyHeading')">
    <p class="max-w-prose text-sm text-muted-foreground">{{ i18n.t('settingsDownloadHint') }}</p>
    <RowList>
      <li v-for="{ organization } in session.memberships" :key="organization.id">
        <ListRow>
          <bdi>{{ organization.name }}</bdi>
          <template #end>
            <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="busy" :aria-label="`${i18n.t('accountExport')} · ${organization.name}`" @click="download(organization)">
              <Spinner v-if="busy && reading === organization.id" aria-hidden="true" /><Download v-else aria-hidden="true" />{{ i18n.t(busy && reading === organization.id ? 'settingsDownloading' : 'accountExport') }}
            </Button>
          </template>
        </ListRow>
      </li>
    </RowList>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
  </PageSection>
</template>
