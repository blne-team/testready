<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef } from 'vue'
import { UserPlus } from '@lucide/vue'
import { peopleLimits, type AccountLink, type MemberGroup } from '@testready/shared'
import { readWhole } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import DialogContent from '@/ui/DialogContent.vue'
import StepTrack from '@/ui/StepTrack.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { peopleApi } from './api'
import IssuedLink from './IssuedLink.vue'

/** Invites someone in three steps: who, which groups give them their roles, and the link to send, which shows only here. */
const emit = defineEmits<{ invited: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const steps = ['inviteStepWho', 'inviteStepGroups', 'inviteStepLink'] as const satisfies readonly TextKey[]
const open = ref(false)
const step = ref(0)
const name = ref('')
const email = ref('')
const joining = ref<string[]>([])
const groups = shallowRef<MemberGroup[]>([])
const link = shallowRef<AccountLink>()
const form = useTemplateRef<HTMLFormElement>('form')
const titles = computed(() => [i18n.t('managerInviteTitle'), i18n.t('inviteJoins', { name: name.value.trim() }), i18n.t('managerInvitationLinkFor', { name: name.value.trim() })])

function begin() {
  step.value = 0
  name.value = email.value = ''
  joining.value = []
  link.value = undefined
  message.value = null
}
async function go(to: number) {
  message.value = null
  step.value = to
  await nextTick()
  form.value?.querySelector<HTMLElement>('input, [role=checkbox]')?.focus()
}
/** The groups this person may add people to; without any, there is nothing to choose. */
const chooseGroups = () => run(async signal => {
  const { rows } = await readWhole(peopleApi.groups, page => ({ rows: page.items }), signal)
  if (signal.aborted) return
  groups.value = rows.filter(group => group.can.includes('groups.members.write'))
  await go(1)
}, 'requestLoadFailed')
const invite = () => run(async signal => {
  const invited = await peopleApi.invite({ name: name.value.trim(), email: email.value.trim() || null, groupIds: joining.value }, signal)
  if (signal.aborted) return
  link.value = invited.link
  step.value = 2
  emit('invited')
}, 'managerInviteError')
const forward = [chooseGroups, invite, async () => { open.value = false }] as const
function submit() {
  if (form.value?.reportValidity()) void forward[step.value as 0 | 1 | 2]()
}
function toggle(group: string, on: boolean) {
  joining.value = on ? [...joining.value, group] : joining.value.filter(entry => entry !== group)
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="shown => { if (shown) begin() }">
    <DialogTrigger as-child><Button type="button"><UserPlus aria-hidden="true" />{{ i18n.t('managerInvite') }}</Button></DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" @interact-outside="step && $event.preventDefault()">
      <form ref="form" class="grid gap-5" @submit.prevent="submit">
        <StepTrack :steps="steps.map(key => i18n.t(key))" :at="step" :label="i18n.t('managerInviteTitle')" class="pe-8" />
        <DialogHeader>
          <DialogTitle class="wrap-anywhere">{{ titles[step] }}</DialogTitle>
          <DialogDescription>{{ i18n.t((['managerInviteDescription', 'groupsIntro', 'managerInvitationReady'] as const)[step]!) }}</DialogDescription>
        </DialogHeader>
        <template v-if="step === 0">
          <Field><FieldLabel :for="`${id}-name`">{{ i18n.t('managerAccountName') }}</FieldLabel><Input :id="`${id}-name`" v-model="name" dir="auto" autocomplete="off" required pattern=".*\S.*" :maxlength="peopleLimits.accountName" :disabled="busy" /></Field>
          <Field>
            <FieldLabel :for="`${id}-email`">{{ i18n.t('managerAccountEmail') }}</FieldLabel>
            <Input :id="`${id}-email`" v-model="email" type="email" dir="ltr" autocomplete="off" :maxlength="peopleLimits.email" :disabled="busy" :aria-describedby="`${id}-email-hint`" />
            <FieldDescription :id="`${id}-email-hint`">{{ i18n.t('managerAccountEmailHint') }}</FieldDescription>
          </Field>
        </template>
        <template v-else-if="step === 1">
          <ul v-if="groups.length" class="grid max-h-72 gap-1 overflow-y-auto">
            <li v-for="group in groups" :key="group.id">
              <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-secondary has-data-[state=checked]:text-secondary-foreground">
                <Checkbox :model-value="joining.includes(group.id)" :disabled="busy" @update:model-value="on => toggle(group.id, on === true)" /><bdi class="wrap-anywhere">{{ group.name }}</bdi>
              </label>
            </li>
          </ul>
          <p v-else class="text-sm">{{ i18n.t('managerInviteNoGroups') }}</p>
          <p v-if="!joining.length" class="text-sm text-muted-foreground">{{ i18n.t('inviteNoGroup') }}</p>
        </template>
        <IssuedLink v-else-if="link" :link="link" />
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <Button v-if="step === 1" type="button" variant="outline" :disabled="busy" @click="go(0)">{{ i18n.t('commonBack') }}</Button>
          <Button v-if="step === 2" type="button" variant="outline" @click="begin">{{ i18n.t('inviteAnother') }}</Button>
          <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t((['commonNext', 'managerInviteSubmit', 'commonDone'] as const)[step]!) }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
