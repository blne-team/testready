import equal from 'fast-deep-equal'
import { newId, sectionBatches, type ManagedMaterial, type MaterialDraft, type MaterialSave, type MaterialSection } from '@testready/shared'
import { about } from '@/app/requests/data'
import { HostedRequestError } from '@/app/requests/http'
import { readMaterial } from '@/app/content/materials'
import { orgRead } from '@/app/access/organization'
import { fittedDraftSections } from '@/ui/documents/outlineSections'

/** A material as its page works on it: its draft with all its sections. One not saved yet has no revision. */
export interface MaterialRecord extends Omit<MaterialDraft, 'revision'> { revision: number | null; sections: MaterialSection[] }
/** What the person edits of it. */
export type MaterialEdit = Pick<MaterialRecord, 'title' | 'edition' | 'sourceUrl' | 'practiceSets' | 'file' | 'sections'>
export const editOf = ({ title, edition, sourceUrl, practiceSets, file, sections }: MaterialRecord): MaterialEdit => ({ title, edition, sourceUrl, practiceSets, file, sections })

const teaching = about('teaching')
const at = (id: string) => `/materials/${encodeURIComponent(id)}`

/** An edit as the Worker keeps it: without the space around its texts, and each section within what one request takes. */
const tidied = (edit: MaterialEdit): MaterialEdit => ({
  ...edit, title: edit.title.trim(), edition: edit.edition.trim(), sourceUrl: edit.sourceUrl.trim(),
  sections: fittedDraftSections(edit.sections.map(section => ({ ...section, locator: section.locator.trim(), text: section.text.trim() }))),
})

async function read(id: string, signal: AbortSignal): Promise<MaterialRecord> {
  const { material } = await orgRead<{ material: MaterialDraft }>(at(id), signal)
  const { sections } = await readMaterial({ materialId: id, revision: material.revision }, signal)
  return { ...material, sections }
}

/** `record` as `now` says it stands, read again when someone else saved its draft meanwhile. */
const standing = async (record: MaterialRecord, { material: now }: { material: ManagedMaterial }, signal: AbortSignal): Promise<MaterialRecord> =>
  now.revision === record.revision ? { ...record, ...now } : read(record.id, signal)

export const materialsApi = {
  one: (id: string) => teaching.one(at(id), signal => read(id, signal)),
  /** A material of `course` before its first save, kept where it is read once it is saved. */
  begun: (id: string, course: string) => teaching.one(at(id), async (): Promise<MaterialRecord> => ({
    id, collectionId: course, title: '', edition: '', sourceUrl: '', practiceSetIds: [], practiceSets: [], file: null, sections: [],
    revision: null, publishedRevision: null, state: 'draft', changed: null, can: [],
  })),
  /** Where the originals of a course's materials are stored (`importOriginal`). */
  originals: (course: string) => `/collections/${encodeURIComponent(course)}/material-files`,
  /**
   * Saves `edit` over the draft `record` and answers it as it then stands: its details, then its sections in batches unless
   * they are as they were (`written` hears how many of how many). When someone else saved it first, the refusal carries the
   * whole material as `current`, where the Worker's names only its title and state.
   */
  async save(record: MaterialRecord, edit: MaterialEdit, signal: AbortSignal, written: (done: number, of: number) => void): Promise<MaterialRecord> {
    const next = tidied(edit)
    // Sets this person may not read stay linked: the page cannot show them, so it did not take them off.
    const unseen = record.practiceSetIds.filter(id => !record.practiceSets.some(set => set.id === id))
    const practiceSetIds = [...next.practiceSets.map(set => set.id), ...unseen]
    const details = { collectionId: record.collectionId, title: next.title, edition: next.edition, sourceUrl: next.sourceUrl, practiceSetIds, file: next.file?.id ?? null, revision: record.revision }
    try {
      if (record.revision !== null && equal(next.sections, record.sections)) {
        const { material } = await teaching.send<{ material: ManagedMaterial }>(at(record.id), signal, 'PUT', { ...details, keepSections: true })
        return { ...record, ...next, practiceSetIds, ...material }
      }
      const { save } = await teaching.send<MaterialSave>(at(record.id), signal, 'PUT', details)
      const batches = sectionBatches(next.sections)
      let from = 0
      let saved: { material: ManagedMaterial }
      for (const [index, sections] of batches.entries()) {
        saved = await teaching.send(`${at(record.id)}/sections`, signal, 'PUT', { save, from, sections, last: index === batches.length - 1 })
        written(from += sections.length, next.sections.length)
      }
      return { ...record, ...next, practiceSetIds, ...saved!.material }
    } catch (error) {
      if (!(error instanceof HostedRequestError) || (error.code !== 'management_conflict' && error.code !== 'material_save_changed')) throw error
      const current = await read(record.id, signal)
      // It holds this very edit when the answer to an earlier try was lost on its way.
      if (equal(editOf(current), next)) return current
      throw new HostedRequestError(409, { error: 'management_conflict', current })
    }
  },
  publish: async (record: MaterialRecord, signal: AbortSignal) =>
    standing(record, await teaching.send<{ material: ManagedMaterial }>(`${at(record.id)}/publication`, signal, 'PUT', { revision: record.revision }), signal),
  withdraw: async (record: MaterialRecord, signal: AbortSignal) =>
    standing(record, await teaching.send<{ material: ManagedMaterial }>(`${at(record.id)}/publication`, signal, 'DELETE'), signal),
  remove: (id: string, signal: AbortSignal) => teaching.send<void>(at(id), signal, 'DELETE'),
}

/** A section to write by hand. */
export const newSection = (): MaterialSection => ({ id: newId(), locator: '', text: '', format: 'plain' })
