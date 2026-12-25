<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type { AccountLink, Member, MemberAction } from '@testready/shared'
import { useKept, useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import IssuedLink from './IssuedLink.vue'
import { peopleApi } from '../api'
import { actions } from './memberActions'

/** Asks before an action on a member, does it, and shows the link it issued or offers to take it back. */
const props = defineProps<{ member: Pick<Member, 'id' | 'name'> }>()
const action = defineModel<MemberAction | null>({ required: true })
const i18n = useI18nStore()
const id = useId()
const router = useRouter()
const kept = useKept()
const option = ref(false)
const link = shallowRef<AccountLink>()
/** The action asked about, which its dialog still shows as it closes. */
const asked = shallowRef<MemberAction>('renew_invitation')
const what = computed(() => actions[asked.value])
const effect = computed(() => i18n.t(what.value.effect, what.value.hours && { hours: i18n.t(what.value.hours.key, what.value.hours.hours) }))

const { busy, message, save, clear } = useSave(({ which, option: chosen }: { which: MemberAction; option: boolean }, signal) => actions[which].run(props.member.id, chosen, signal), {
  async onSaved(issued, { which }) {
    const { done, undo, ends } = actions[which]
    if (issued) link.value = issued
    else action.value = null
    if (done) toast.success(i18n.t(done, { name: props.member.name }), undo && { action: { label: i18n.t('commonUndo'), onClick: () => save({ which: undo, option: false }) } })
    if (!ends) return
    await router.replace({ name: 'people', params: { memberId: '' } })
    await kept.drop(peopleApi.member(props.member.id))
  },
})
watch(action, next => {
  if (!next) return
  asked.value = next
  option.value = false
  link.value = undefined
  clear()
})
</script>

<template>
  <Dialog :open="!!action" @update:open="open => { if (!open && !busy) action = null }">
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <form class="grid gap-5" @submit.prevent="save({ which: asked, option })">
        <DialogHeader>
          <DialogTitle>{{ i18n.t(what.label) }}</DialogTitle>
          <DialogDescription><bdi class="block font-medium text-foreground wrap-anywhere">{{ member.name }}</bdi>{{ effect }}</DialogDescription>
        </DialogHeader>
        <IssuedLink v-if="link" :link="link" />
        <Field v-else-if="what.option" orientation="horizontal">
          <Checkbox :id="`${id}-option`" v-model="option" :disabled="busy" />
          <FieldContent>
            <FieldLabel :for="`${id}-option`">{{ i18n.t(what.option.label) }}</FieldLabel>
            <FieldDescription>{{ i18n.t(what.option.hint) }}</FieldDescription>
          </FieldContent>
        </Field>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <Button v-if="link" type="button" @click="action = null">{{ i18n.t('commonDone') }}</Button>
          <template v-else>
            <DialogClose as-child><Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button></DialogClose>
            <Button type="submit" :variant="what.destructive ? 'destructive' : 'default'" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t(what.label) }}</Button>
          </template>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
