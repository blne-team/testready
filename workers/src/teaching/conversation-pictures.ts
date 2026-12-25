import { assistantLimits, rasterImageFits } from '@testready/shared'
import type { ImageContent } from '@earendil-works/pi-ai'
import { me, ScopedRepository, withMe } from '../access/repository'
import { toBase64 } from '../platform/crypto/digest'
import { fail, type RequestContext } from '../platform/web/http'
import { fileStorageOf, fileStorageRoom, type FileUse } from '../platform/storage/quotas'
import { notFound } from '../platform/web/request'
import { claimed, claimedOtherwise, claimWindowStart, refusedFile, storedFiles, uploadedFile } from '../platform/storage/stored-objects'

/**
 * Pictures members show the assistant, stored files under ids the browser chooses, each claimed for its member
 * (`conversation_pictures`) before a question may name it. SQL on the claim `file`: a turn names it.
 */
export const conversationPictureUse = 'EXISTS (SELECT 1 FROM conversation_turns t WHERE t.organization_id = file.organization_id AND t.picture_id = file.key)'

/** Picture ?3 is free for the member. */
const free = `${me} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM conversation_pictures other WHERE other.organization_id = ?1 AND other.id = ?3 AND other.member_id <> ${me})
  AND NOT ${claimedOtherwise('conversation_picture', '?3')}`

/** The member's own pictures. Nobody else sees them, and they count toward the member's stored files (`files`). */
export class ConversationPictures extends ScopedRepository {
  constructor(private readonly c: RequestContext, private readonly files: FileUse) { super(c.get('scope')) }

  /** Stores the request's body as picture `id`. */
  async upload(id: string) {
    const { c, files } = this
    const source = uploadedFile(c, rasterImageFits)
    if (source.file.bytes > assistantLimits.pictureBytes) return fail(c, 'file_too_large', 413, { maxBytes: assistantLimits.pictureBytes })
    // ?3 is the picture, ?4 the start of the claim window and ?5 its size.
    const args = [id, claimWindowStart(), source.file.bytes] as const
    const stored = await storedFiles(c).storeFor({
      check: this.prepare(`${withMe} SELECT storage.room, storage.used, storage.quota FROM ${fileStorageOf(files, me, '?4', '?5', '?3')} WHERE ${free}`, ...args),
      insert: this.prepare(`${withMe} INSERT INTO conversation_pictures (organization_id, id, member_id) SELECT ?1, ?3, ${me}
        WHERE ${free} AND ${fileStorageRoom(files, me, '?4', '?5', '?3')} AND ${claimed('conversation_picture', '?3')} ON CONFLICT DO NOTHING`, ...args),
      written: this.prepare(`${withMe} SELECT 1 FROM conversation_pictures WHERE organization_id = ?1 AND id = ?3 AND member_id = ${me}`, id),
    }, 'conversation_picture', id, source)
    return stored === 'stored' ? c.body(null, 204) : refusedFile(c, stored)
  }

  /** Which of the pictures `ids` are the member's. */
  private async mine(ids: readonly string[]) {
    const { results } = await this.prepare(`${withMe} SELECT id FROM conversation_pictures WHERE organization_id = ?1 AND member_id = ${me} AND id IN (SELECT value FROM json_each(?3))`, JSON.stringify(ids)).all<{ id: string }>()
    return results.map(row => row.id)
  }

  async serve(id: string) {
    const [key] = await this.mine([id])
    return key ? storedFiles(this.c).serve(this.c, key, { personal: true }) : notFound(this.c)
  }

  /** The pictures `ids` as a model reads them, by id, without those that are gone or not the member's. */
  async read(ids: readonly string[]): Promise<Map<string, ImageContent>> {
    if (!ids.length) return new Map()
    const files = storedFiles(this.c)
    const read = await Promise.all((await this.mine(ids)).map(async (id): Promise<[string, ImageContent][]> => {
      const file = await files.read(id)
      return file ? [[id, { type: 'image', data: toBase64(file.bytes), mimeType: file.type }]] : []
    }))
    return new Map(read.flat())
  }
}
