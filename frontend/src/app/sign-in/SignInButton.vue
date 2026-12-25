<script setup lang="ts">
import { LogIn } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import { Dialog, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import SignInOptions from './SignInOptions.vue'
import { useSession } from '../access/session'
import { useSignIn } from './useSignIn'

/** Signs in with a passkey, or offers every way to when the site has more than one. */
const i18n = useI18nStore()
const session = useSession()
const { busy, signIn } = useSignIn()
</script>

<template>
  <Dialog v-if="session.providers.length">
    <DialogTrigger as-child>
      <Button size="sm"><LogIn class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignIn') }}</Button>
    </DialogTrigger>
    <DialogContent class="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('signInDialogTitle') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('signInDialogHint') }}</DialogDescription>
      </DialogHeader>
      <SignInOptions />
    </DialogContent>
  </Dialog>
  <Button v-else size="sm" :disabled="busy" @click="signIn"><LogIn class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignIn') }}</Button>
</template>
