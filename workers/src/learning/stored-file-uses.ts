import type { Bindings } from '../platform/http'
import type { FileUse } from '../platform/quotas'
import { sweepStoredFiles, type StoredFileKind } from '../platform/stored-objects'
import { materialFileUse } from '../catalog/materials'
import { questionImageUse } from '../catalog/question-images'
import { boardImageUse } from './board-images'
import { lectureImageUse } from './lecture-images'
import { narrationClipUse } from './narration-clips'

/**
 * Each kind's use of a stored file: SQL on the claim `file` that holds while something uses it. Learning is the highest
 * layer that holds a kind, so it gathers them for the one sweep and for what a learner's stored files count.
 */
const fileUses = {
  question_image: questionImageUse,
  material_file: materialFileUse,
  own_material_file: materialFileUse,
  board_image: boardImageUse,
  lecture_image: lectureImageUse,
  narration_clip: narrationClipUse,
} as const satisfies Record<StoredFileKind, string>

/** The daily sweep of every stored file, with each kind's use. */
export const removeUnusedFiles = (env: Bindings) => sweepStoredFiles(env, fileUses)

/**
 * SQL: the bytes of files account `account` keeps (`FileUse`), which its file quota bounds: the images on its boards, the
 * originals of its own materials and the images of the lectures of its own learnings, each while it is within its claim
 * window or used (`fileUses`, the sweep's rule).
 */
export const fileUse: FileUse = (account, windowStart, except = 'NULL') => `COALESCE((SELECT SUM(file.bytes) FROM stored_files file
    WHERE file.key IS NOT ${except} AND file.key IN (
      SELECT id FROM board_images WHERE user_id = ${account}
      UNION ALL SELECT id FROM material_files WHERE user_id = ${account}
      UNION ALL SELECT i.id FROM lecture_images i JOIN learning_lectures l ON l.id = i.lecture_id JOIN learnings g ON g.id = l.learning_id
        WHERE g.owner_id = ${account})
    AND (file.created_at >= ${windowStart} OR CASE file.kind
      ${(['board_image', 'own_material_file', 'lecture_image'] as const).map(kind => `WHEN '${kind}' THEN ${fileUses[kind]}`).join(' ')} END)), 0)`
