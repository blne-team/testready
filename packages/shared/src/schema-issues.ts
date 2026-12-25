/**
 * Why a shared schema refuses a value beyond what Zod's own issue codes say: the `reason` in a custom issue's `params`,
 * with the values its message names. The Worker and agents read an issue's English message; the browser says it in the
 * interface language by its reason.
 */
export type SchemaIssueReason =
  // A lesson page: an id used twice; an object's region that the page lacks, a box missing in a figure region or given in
  // a flow region, a plot or drawing outside a figure region, a lecture file's alt text (an image's, an animation's)
  // against its `decorative`, an object without words; a step's object that the page lacks, a named part it lacks, an
  // object added twice or not yet added, and a question a step asks that is not a question or not on the board yet; an
  // illustration its vocabulary does not read; a scenario's states that do not match its actions and bindings, or a
  // state cue outside its actions; a cue or binding whose target cannot take its track or is driven already; a track's
  // intervals out of order; a phrase the step's narration does not say (with the nearest it does, `phrase_near`) or says
  // more than once, narration a voice says otherwise than it is written, moments given in two ways or out of order, a
  // timed erase where objects stack, an object erased and added again in a timed step, and a movement over several clips;
  // an expression that names a quantity its page does not have, or one that is not on the board while it is used, a plot of
  // quantities without a range of its own, a control that changes nothing, and a point no control can move; a model's rod
  // without a length, and more shapes than a model holds
  | 'id_taken' | 'region_missing' | 'box_needed' | 'box_unwanted' | 'plot_in_flow' | 'drawing_in_flow' | 'alt_unwanted'
  | 'alt_needed' | 'words_missing' | 'object_missing' | 'part_missing' | 'already_added' | 'not_added' | 'ask_not_question'
  | 'ask_not_added' | 'illustration' | 'scenario_state' | 'motion_target' | 'motion_interval'
  | 'phrase_missing' | 'phrase_near' | 'phrase_repeated' | 'say_not_spoken' | 'moment_mixed' | 'moment_order'
  | 'erase_in_flow' | 'object_readded' | 'cue_across_clips'
  | 'model_rod' | 'model_shapes' | 'quantity_missing' | 'quantity_off' | 'plot_needs_range' | 'control_unused' | 'point_drag'
  // A board object: a box outside its container, a section cited twice, points that are not x, y pairs; a plot's
  // expression it does not draw and an axis from a larger to a smaller value; more TeX macros than a lesson defines
  | 'box_outside' | 'cites_repeated' | 'points_odd' | 'plot_expression' | 'axis_order' | 'macros_many'
  // An item: options that share an id, a choice without a correct option, a text entry response with every blank empty
  | 'option_ids' | 'correct_option' | 'blanks_empty'

/** A custom issue's `params`: its reason, with the values its message names (an id, a region). */
export const issueParams = (reason: SchemaIssueReason, values: Record<string, string> = {}) => ({ reason, ...values })
