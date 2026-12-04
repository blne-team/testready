import type { MessageKey } from '@/i18n/messages'

/** What an editor's status line says about its draft: never saved, edited since its last save, or saved. */
export function draftStatus(revision: number | null, dirty: boolean): MessageKey {
  return revision === null ? 'contentNotSaved' : dirty ? 'contentUnsavedChanges' : 'contentAllSaved'
}
