import type { TextUse } from '../../platform/storage/quotas'

/**
 * SQL: the bytes of text member `member` keeps in D1 (`TextUse`), which their text quota bounds: what grows with what they
 * add, each counted once as they wrote it, without reading the text. The sections of their own materials (`bytes`, summed
 * from `material_sections_bytes`), their boards (`boards.item_bytes`) and the draft pages of the lectures of their own
 * learnings (`bytes`, summed from `lecture_pages_bytes`; the copy a learning publishes is D1's, as a material's searchable
 * passages are). Learning is the highest layer that holds a kind, so it gathers them; its tables take names of their own,
 * so `member` may name a column of the statement around it.
 */
export const textUse: TextUse = member => `(COALESCE((SELECT SUM(text_section.bytes) FROM materials text_material
    JOIN material_sections text_section ON text_section.organization_id = ?1 AND text_section.material_id = text_material.id
    WHERE text_material.organization_id = ?1 AND text_material.owner_id = ${member}), 0)
  + COALESCE((SELECT SUM(text_board.item_bytes) FROM boards text_board WHERE text_board.organization_id = ?1 AND text_board.member_id = ${member}), 0)
  + COALESCE((SELECT SUM(text_page.bytes) FROM learnings text_learning
    JOIN learning_lectures text_lecture ON text_lecture.organization_id = ?1 AND text_lecture.learning_id = text_learning.id
    JOIN lecture_pages text_page ON text_page.organization_id = ?1 AND text_page.lecture_id = text_lecture.id AND text_page.copy = 'draft'
    WHERE text_learning.organization_id = ?1 AND text_learning.owner_id = ${member}), 0))`
