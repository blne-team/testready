import type { Bindings } from '../../platform/web/http'
import type { FileUse } from '../../platform/storage/quotas'
import { sweepStoredFiles, type StoredFileKind } from '../../platform/storage/stored-objects'
import { materialFileUse } from '../../catalog/materials/materials'
import { questionImageUse } from '../../catalog/questions/question-images'
import { conversationPictureUse } from '../../teaching/conversation-pictures'
import { lectureMediaUse } from '../lectures/lecture-media'
import { forgetUnsaidClips, narrationClipUse } from '../lectures/narration-clips'

/** SQL on the claim `file`: a draft the assistant changed shows it again once the change is undone, which it still can be. */
const undoUse = `EXISTS (SELECT 1 FROM assistant_change_files shown JOIN assistant_changes change ON change.organization_id = shown.organization_id AND change.id = shown.change_id AND change.state = 'done'
  WHERE shown.organization_id = file.organization_id AND shown.key = file.key)`

/**
 * Each kind's use of a stored file: SQL on the claim `file` that holds while something uses it. Learning is the highest
 * layer that holds a kind, so it gathers them for the one sweep and for what a learner's stored files count.
 */
const fileUses = {
  question_image: `(${questionImageUse} OR ${undoUse})`,
  material_file: materialFileUse,
  lecture_media: `(${lectureMediaUse} OR ${undoUse})`,
  narration_clip: narrationClipUse,
  conversation_picture: conversationPictureUse,
} as const satisfies Record<StoredFileKind, string>

/** The daily sweep of every stored file, with each kind's use. */
export async function removeUnusedFiles(env: Bindings) {
  await forgetUnsaidClips(env.DB)
  await sweepStoredFiles(env, fileUses)
}

/**
 * SQL: the bytes of files member `member` keeps (`FileUse`), which their file quota bounds: the
 * originals of their own materials, the files of the lectures of their own learnings and the pictures they showed the
 * assistant, each while it is within its claim window or used (`fileUses`, the sweep's rule).
 */
export const fileUse: FileUse = (member, windowStart, except = 'NULL') => `COALESCE((SELECT SUM(file.bytes) FROM stored_files file
    WHERE file.organization_id = ?1 AND file.key IS NOT ${except} AND file.key IN (
      SELECT id FROM material_files WHERE organization_id = ?1 AND owner_id = ${member}
      UNION ALL SELECT id FROM conversation_pictures WHERE organization_id = ?1 AND member_id = ${member}
      UNION ALL SELECT m.id FROM learnings g JOIN learning_lectures l ON l.organization_id = ?1 AND l.learning_id = g.id
        JOIN lecture_media m ON m.organization_id = ?1 AND m.lecture_id = l.id WHERE g.organization_id = ?1 AND g.owner_id = ${member})
    AND (file.created_at >= ${windowStart} OR CASE file.kind
      ${(['material_file', 'lecture_media', 'conversation_picture'] as const).map(kind => `WHEN '${kind}' THEN ${fileUses[kind]}`).join(' ')} END)), 0)`
