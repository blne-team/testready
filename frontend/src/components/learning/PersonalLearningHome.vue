<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRightIcon, FolderIcon, PlusIcon } from '@heroicons/vue/24/outline'
import { personalLearningLimits, type PersonalSpaceSummary } from '@exameow/shared'
import type { HostedRequestError } from '@/api/hosted'
import { personalLearning, personalSpaceRoute } from '@/api/personalLearning'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ spaces: PersonalSpaceSummary[] }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const router = useRouter()
const { busy, message, run } = useManagerTask(error => emit('denied', error))
const creating = ref(false)
const title = ref('')
const field = ref<HTMLInputElement>()
const addButton = ref<HTMLButtonElement>()
let pendingId: string | undefined

async function open() {
  creating.value = true
  await nextTick()
  field.value?.focus()
}

async function cancel() {
  creating.value = false
  title.value = ''
  pendingId = undefined
  message.value = null
  await nextTick()
  addButton.value?.focus()
}

function create() {
  const name = title.value.trim()
  if (!name) return
  pendingId ??= crypto.randomUUID()
  const id = pendingId
  void run(async signal => {
    const { space } = await personalLearning.createSpace(id, name, signal)
    if (!signal.aborted) await router.push(personalSpaceRoute(space.id))
  }, undefined, 'personalSpaceCreateError')
}
</script>

<template>
  <section class="personal-home" aria-labelledby="my-learning-heading">
    <header>
      <h2 id="my-learning-heading">{{ i18n.t('personalMySpaces') }}</h2>
      <button ref="addButton" type="button" class="btn-filled" :aria-expanded="creating" @click="open">
        <PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('learningNewSpace') }}
      </button>
    </header>
    <form v-if="creating" class="personal-create" @submit.prevent="create" @keydown.esc.prevent="cancel">
      <label for="my-space-name">{{ i18n.t('learningSpaceName') }}</label>
      <input id="my-space-name" ref="field" v-model="title" class="input-outlined" type="text" dir="auto" required :maxlength="personalLearningLimits.title" :disabled="busy" />
      <div class="personal-actions">
        <button type="submit" class="btn-filled" :disabled="busy || !title.trim()">{{ i18n.t('personalCreateSpace') }}</button>
        <button type="button" class="btn-text" :disabled="busy" @click="cancel">{{ i18n.t('practiceCancel') }}</button>
      </div>
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
    </form>
    <ul v-if="props.spaces.length" class="personal-space-list">
      <li v-for="space in props.spaces" :key="space.id">
        <RouterLink :to="personalSpaceRoute(space.id)">
          <FolderIcon class="size-5 shrink-0" aria-hidden="true" />
          <span dir="auto">{{ space.title }}</span><ArrowRightIcon class="size-4 shrink-0" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
    <p v-else-if="!creating" class="personal-empty">{{ i18n.t('personalSpacesEmpty') }}</p>
  </section>
</template>

<style scoped>
.personal-home { display: grid; gap: .85rem; }
.personal-home header, .personal-space-list a, .personal-actions { display: flex; align-items: center; gap: .65rem; }
.personal-home header { justify-content: space-between; flex-wrap: wrap; }
.personal-home h2 { font-size: 1.32rem; font-weight: 680; }
.personal-home header button { display: inline-flex; align-items: center; gap: .45rem; }
.personal-empty { border-block: 1px solid rgb(var(--md-outline-variant)); color: rgb(var(--md-on-surface-variant)); padding-block: 1.15rem; }
.personal-create { display: grid; max-width: 32rem; gap: .45rem; }
.personal-create label { font-size: .875rem; font-weight: 600; }
.personal-space-list { border-block-end: 1px solid rgb(var(--md-outline-variant)); }
.personal-space-list li { border-block-start: 1px solid rgb(var(--md-outline-variant)); }
.personal-space-list a { padding-block: .9rem; color: rgb(var(--md-primary)); font-weight: 620; }
.personal-space-list a:hover span { text-decoration: underline; }
.personal-space-list span { flex: 1; overflow-wrap: anywhere; }
</style>
