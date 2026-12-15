/**
 * Why a shared schema refuses a value beyond what Zod's own issue codes say: the `reason` in a custom issue's `params`,
 * with the values its message names. The Worker and agents read an issue's English message; the browser says it in the
 * interface language by its reason.
 */
export type SchemaIssueReason =
  // A lesson page: an id used twice; an object's region that the page lacks, a box missing in a figure region or given in
  // a flow region, a plot or drawing outside a figure region, an image's alt text against its `decorative`, an object
  // without words; a step's object that the page lacks, a formula part it lacks, an object added twice or not yet added,
  // and a question a step asks that is not a question or not on the board yet
  | 'id_taken' | 'region_missing' | 'box_needed' | 'box_unwanted' | 'plot_in_flow' | 'drawing_in_flow' | 'alt_unwanted'
  | 'alt_needed' | 'words_missing' | 'object_missing' | 'part_missing' | 'already_added' | 'not_added' | 'ask_not_question'
  | 'ask_not_added'
  // A board object: a box outside its container, a section cited twice, points that are not x, y pairs; a plot's
  // expression it does not draw and an axis from a larger to a smaller value; more TeX macros than a lesson defines
  | 'box_outside' | 'cites_repeated' | 'points_odd' | 'plot_expression' | 'axis_order' | 'macros_many'
  // An item: options that share an id, a choice without a correct option, a text entry response with every blank empty
  | 'option_ids' | 'correct_option' | 'blanks_empty'

/** A custom issue's `params`: its reason, with the values its message names (an id, a region). */
export const issueParams = (reason: SchemaIssueReason, values: Record<string, string> = {}) => ({ reason, ...values })
