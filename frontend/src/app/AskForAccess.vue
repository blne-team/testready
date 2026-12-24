<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useId } from 'vue'
import { accessRequestLimits, type OwnAccessRequest } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/ContentName.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { accessRequests } from './accessRequests'
import { useRequestTask } from './useRequestTask'

/**
 * Asking for an item that is closed to the person, wherever they meet it: the Worker says what they would be given, its
 * course or the item itself. Then it shows that the request waits, and can be taken back, or why it was declined.
 * `opened` says that the item opens for them by now.
 */
const props = defineProps<{ item: string }>()
const emit = defineEmits<{ opened: [] }>()
const i18n = useI18nStore()
const id = useId()
const own = shallowRef<OwnAccessRequest>()
const writing = ref(false)
const words = ref('')
const { busy, message, run } = useRequestTask()

function show(read: OwnAccessRequest, signal: AbortSignal) {
  if (signal.aborted) return
  own.value = read
  writing.value = false
  if (!read.place) emit('opened')
}
onMounted(() => run(async signal => {
  const read = await accessRequests.own(props.item, signal)
  if (!signal.aborted) own.value = read
}, 'requestLoadFailed'))
const ask = () => run(async signal => show(await accessRequests.ask(props.item, words.value.trim(), signal), signal), 'askFailed')
const withdraw = () => run(async signal => {
  await accessRequests.withdraw(own.value!.place!.id, signal)
  show(await accessRequests.own(props.item, signal), signal)
}, 'askFailed')

const request = computed(() => own.value?.request)
const declined = computed(() => request.value?.declined)
const mayAsk = computed(() => !request.value || (!!declined.value && declined.value.againAt <= Date.now()))
const day = (time: number) => i18n.d(time, 'date')
</script>

<template>
  <div class="grid justify-items-start gap-3 text-start">
    <template v-if="own?.place">
      <div v-if="request && !declined" role="status" class="grid gap-1">
        <p class="font-medium">{{ i18n.t('askWaiting', { date: day(request.askedAt) }) }}</p>
        <p class="text-sm text-muted-foreground"><ContentName>{{ own.place.name }}</ContentName></p>
      </div>
      <div v-else-if="declined" role="status" class="grid gap-1">
        <p class="font-medium">{{ i18n.t('askDeclined') }}</p>
        <p v-if="declined.reason" class="whitespace-pre-line wrap-anywhere"><ContentName>{{ declined.reason }}</ContentName></p>
        <p v-if="!mayAsk" class="text-sm text-muted-foreground">{{ i18n.t('askAgain', { date: day(declined.againAt) }) }}</p>
      </div>
      <form v-if="writing" class="grid w-full max-w-prose gap-3" @submit.prevent="ask">
        <p><ContentName class="font-medium">{{ own.place.name }}</ContentName></p>
        <Field>
          <FieldLabel :for="`${id}-words`">{{ i18n.t('askWords') }}</FieldLabel>
          <Textarea :id="`${id}-words`" v-model="words" dir="auto" rows="3" :maxlength="accessRequestLimits.words" :disabled="busy" />
        </Field>
        <Button type="submit" class="justify-self-start" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('askSend') }}</Button>
      </form>
      <Button v-else-if="mayAsk" type="button" @click="writing = true">{{ i18n.t('askAccess') }}</Button>
      <Button v-else-if="!declined" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="busy" @click="withdraw">{{ i18n.t('askWithdraw') }}</Button>
    </template>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
  </div>
</template>
