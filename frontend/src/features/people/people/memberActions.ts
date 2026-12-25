import { accountLinkLimits, hourMs, type AccountLink, type MemberAction } from '@testready/shared'
import type { CountKey, TextKey } from '@/i18n/messages'
import { peopleApi } from '../api'

/** What may be done to a member. The Worker says which it would do now (`MemberDetail.actions`); this says what each is. */
interface Action {
  label: TextKey
  /** What it changes, which is asked about first. */
  effect: TextKey
  /** How long a link it issues is good for, when its effect says so. */
  hours?: { key: CountKey; hours: number }
  destructive?: boolean
  /** What its dialog asks besides. */
  option?: { label: TextKey; hint: TextKey }
  run: (id: string, option: boolean, signal: AbortSignal) => Promise<AccountLink | void>
  /** What is said once it is done, with the person's name; an action that issues a link shows the link. */
  done?: TextKey
  /** The action that takes it back. */
  undo?: MemberAction
  /** The person is gone afterwards. */
  ends?: true
}

export const actions: Record<MemberAction, Action> = {
  renew_invitation: { label: 'managerNewInvitationLink', effect: 'managerNewInvitationLinkEffect', run: (id, _option, signal) => peopleApi.renewInvitation(id, signal) },
  withdraw_invitation: { label: 'managerRevokeInvitation', effect: 'managerRevokeInvitationEffect', destructive: true, run: (id, _option, signal) => peopleApi.withdrawInvitation(id, signal), done: 'managerInvitationRevoked', ends: true },
  suspend: { label: 'personSuspend', effect: 'personSuspendEffect', destructive: true, run: (id, _option, signal) => peopleApi.suspend(id, true, signal), done: 'personSuspended', undo: 'reactivate' },
  reactivate: { label: 'personReactivate', effect: 'personReactivateEffect', run: (id, _option, signal) => peopleApi.suspend(id, false, signal), done: 'personBack' },
  recover: {
    label: 'managerRecoveryLink', effect: 'managerRecoveryLinkEffect', hours: { key: 'managerRecoveryLinkHours', hours: Math.round(accountLinkLimits.recoveryMs / hourMs) },
    option: { label: 'managerRemoveSignInMethods', hint: 'managerRemoveSignInMethodsHint' }, run: (id, option, signal) => peopleApi.recover(id, option, signal),
  },
  end_sessions: { label: 'personSignOut', effect: 'personSignOutEffect', run: (id, _option, signal) => peopleApi.endSessions(id, signal), done: 'personSignedOut' },
  delete: { label: 'personDelete', effect: 'personDeleteEffect', destructive: true, run: (id, _option, signal) => peopleApi.remove(id, signal), done: 'personDeleted', ends: true },
}
