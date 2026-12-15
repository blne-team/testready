import type { TextUse } from '../platform/quotas'

/**
 * SQL: the bytes of text account `account` keeps in D1 (`TextUse`), which its text quota bounds: what grows with what it
 * adds, each counted once as it wrote it, without reading the text. The sections of its own materials (`bytes`, summed
 * from `material_sections_bytes`), the items of its boards (`learning_boards.item_bytes`, kept by `itemWrites`) and the
 * draft pages of the lectures of its own learnings (`bytes`, summed from `lecture_pages_bytes`; the copy a learning
 * publishes is D1's, as a material's searchable passages are). Learning is the highest layer that holds a kind, so it
 * gathers them; its tables take names of their own, so `account` may name a column of the statement around it.
 */
export const textUse: TextUse = account => `(COALESCE((SELECT SUM(text_section.bytes) FROM materials text_material
    JOIN material_sections text_section ON text_section.material_id = text_material.id WHERE text_material.user_id = ${account}), 0)
  + COALESCE((SELECT SUM(text_board.item_bytes) FROM learning_boards text_board WHERE text_board.user_id = ${account}), 0)
  + COALESCE((SELECT SUM(text_page.bytes) FROM learnings text_learning JOIN learning_lectures text_lecture ON text_lecture.learning_id = text_learning.id
    JOIN lecture_pages text_page ON text_page.lecture_id = text_lecture.id AND text_page.copy = 'draft' WHERE text_learning.owner_id = ${account}), 0))`
