import {
  boardColors, boardComponents, boardMarks, boardObjectKinds, boardObjectLimits, boxedKind, itemLimits, lessonCheckLimits, plotFunctions, plotLimits, storyboardLimits,
} from '@testready/shared'
import { motionInstructions } from '../tutor/lesson-instructions'

const kinds = (test: (kind: typeof boardObjectKinds[number]) => boolean) => boardObjectKinds.filter(kind => boardComponents[kind].page && test(kind)).join(', ')

/**
 * What an agent reads to write a lesson well, a topic at a time (the `lesson_guide` tool): how to work and what makes a
 * lesson teach (`start`), then the format by what the lesson needs. Limits and vocabularies come from the shared contract,
 * so the guide never says otherwise than the schema that checks a save. It holds craft, never a site's own policy.
 */
const topics = {
  start: {
    about: 'how to work, and what makes a lesson teach; read it first',
    text: `# Writing a lesson

A lesson is a board built up in steps while a voice explains it. The learner sets the pace, answers questions, moves controls and can ask a tutor. It is not a video and not a document.

## How to work
1. Read the learning (get_learning) and the sections you will teach from (read_material). Take facts, terms and numbers from them and cite them.
2. Plan before you write: the lecture's objectives, one page for each idea, the steps of each page, and where the learner answers. If a person is with you, show them the plan first.
3. Read the topics you need here: format always; figures for anything drawn; motion for timing and movement; questions for question stops.
4. Write one page (write_lesson), fix every problem it returns, and look at it (view_page). Correct what you see, then write the next page.
5. When all pages are good, run check_lesson over the whole lesson, then prepare_narration until nothing remains. A person publishes.

## What makes it teach
- Start from a question or a problem the learner can picture. Say the rule when it is needed, and show it working on a real case.
- One new idea a step. If a step needs "and then", it is two steps.
- The voice explains and the page shows. Put on the page what helps to look at: the drawing, the formula, the key words, the numbers of the case. Never a paragraph the voice is reading.
- Prefer a drawing of the thing to words about it. Build one figure up across the page's steps, so that each step adds or changes a part of it.
- Point as you speak: show, mark or move each thing at the moment the voice names it (motion).
- Something moves only when its meaning changes: a switch closes, a value grows, a term goes to the other side. Decoration never moves.
- Ask before you tell. At a step the learner can almost take alone, ask first, then show it. Ask about a new case after a rule, not for the words just said.
- Work an example all the way to its answer, with units, and say why each step is allowed.
- End with what to remember in one or two lines, or with a question that uses it.

## How it should look
- One thing matters at a time. The figure is the largest thing on the page, its labels are short, and the rest is quiet.
- Use the page: leave margins, line things up, and do not crowd one corner. Two or three regions are enough.
- Give each colour one meaning in the whole lesson, such as red for danger or blue for current, and keep it.
- Start a new page for a new idea, instead of filling one.`,
  },
  format: {
    about: 'pages, regions, objects and steps',
    text: `# Pages, regions, objects and steps

A lesson has any number of pages, shown side by side. A page is a 16:10 board with its own \`regions\`, \`objects\` and \`steps\`. On a phone the regions stack in order, so put them in reading order.

- **Regions** each have a \`box\` {x, y, width, height} in percent of the page. In a \`figure\` region every object has a \`box\` in percent of the region, so a drawing stays exact. In a \`flow\` region objects stack in order and have no box, and the region scrolls what outgrows it. A common page is a figure of about 60 by 90 beside a flow region of about 35 by 90.
- **Objects** each have an \`id\` unique in the whole lesson (a repeated one is refused as lesson_id_taken), a \`kind\` and the \`region\` of their page they sit in. Kinds: heading, text (Markdown with $math$, up to ${boardObjectLimits.textChars} characters), label (a few words), callout (Markdown with a tone), rectangle, ellipse, line, arrow, path, plot, illustration, image, animation, control, readout, scenario and question. ${kinds(boxedKind)} belong in figure regions. Colours are ${boardColors.join(', ')}. Any object may carry \`lang\` when it differs from the lesson's, \`alt\` (up to ${boardObjectLimits.altChars} characters) and \`cites\`, up to ${boardObjectLimits.cites} sections it draws on, each {materialId, revision, sectionId}, which learners open beside it.
- **Steps** say their narration (\`say\`, read aloud) while their \`ops\` \`add\`, \`emphasize\` (${boardMarks.join(', ')}) or \`erase\` objects of their page by id, each at a moment of what the step says when it carries \`at\` (topic motion). An object is added before it is marked or erased. An object no step adds is never seen.
- \`say\` is what the voice says and \`caption\` what the learner reads under the page, when the two are written differently.
- **Size of words.** In a figure region a heading's box needs about 12 percent of the page's height a line, and a label's about 7. Words that outgrow their box are cut: view_page marks them.
- **Math** is TeX in $…$ or $$…$$ (KaTeX, with \\ce{} for chemistry). The lesson's optional \`macros\` define commands for all its formulas. Wrap one term as \\htmlData{part=name}{…} to mark it alone, with \`part: "name"\` on emphasize.`,
  },
  figures: {
    about: 'drawings, illustrations, plots, images and animations',
    text: `# Figures

Choose the simplest that shows the idea: an illustration for a thing or a circuit, a plot for a relation, an image for what must look real, an animation for a movement too rich for cues.

- **Shapes.** rectangle and ellipse fill their box. line and arrow have \`points\`, x, y pairs in percent of their box. path has \`d\` in its box's own 0–100 coordinates (up to ${boardObjectLimits.pathChars} characters). They carry no words: put a label beside them.
- **Illustration.** \`alt\` and \`svg\`: a viewBox with shapes, groups, text and use, and in defs the gradients, patterns, clip paths, masks, filters, markers and symbols they refer to by local url(#id) or href="#id". No style attributes, style sheets, scripts, SVG animation, or external or embedded files. Give each part you will mark or move an id on its shape, group or text: \`emphasize\` with \`part\` marks it, and a cue or binding with \`part\` moves it. Draw one illustration with several named parts instead of many loose shapes, and draw it on a dark board: use light or saturated strokes.
- **Plot.** \`x\` is the [from, to] range it shows and \`y\` optionally fixes the other axis; \`xLabel\` and \`yLabel\` name them and \`grid\` draws a grid. \`graphs\` (up to ${plotLimits.graphs}) are functions {fn, color} of x, such as "x^2 - 1" or "sin(2 pi x)" (numbers, x, pi, e, + - * / ^, brackets and ${plotFunctions.join(', ')}; up to ${plotLimits.expressionChars} characters), or point sets {points: [[x, y], …], color, joined} (up to ${plotLimits.points} points). A page's functions, and one call's, hold at most ${plotLimits.saveExpressionChars} characters together (more is refused as plot_expressions_too_long).
- **Image.** \`media\` is an id from upload_lesson_image or generate_lesson_image, or of an image people uploaded to the lecture; \`alt\` describes it, or \`decorative: true\`. It can name \`parts\` of what it shows, each {id, text naming it, shape: rectangle or ellipse, box in percent of the image}; a part shows while a step marks it or a cue presents it.
- **Animation.** A Lottie file's \`media\` from upload_lesson_animation, described like an image, in a figure region. Its \`value\` track is its playhead, 0 its first frame and 1 its last, which a cue plays and a control scrubs. Without either it plays at its own speed, again and again with \`loop: true\`.`,
  },
  motion: {
    about: 'timing to the narration, movement, controls and scenarios',
    text: `# Timing, movement, controls and scenarios

${motionInstructions('authored')}

On an illustration or an image, a cue or a binding with \`part\` moves that part alone. Trace only a line, polyline or path.

## Use them to teach
- Name the thing, and let it appear on its name: {"op": "add", "id": "current", "at": {"said": "current flows"}}.
- Mark the term of a formula, or the part of a figure, as the voice says it.
- On a full page, let the rest step back (focus) while you explain one part of it.
- Move what the sentence says moves, for as long as the sentence says it.
- After you have shown a relation, give the learner a control over it, and say what to try. Let them take hold of the thing itself (drag) where it is a thing one would move.
- Show one relation in several ways at once: the thing, its number (a readout) and its curve with a moving point, all from the same quantities. Then ask what they must change to reach a value.
- Write narration the way a good teacher speaks: short sentences and plain words. A step of two or three sentences is long enough.`,
  },
  questions: {
    about: 'question stops and what they say to each answer',
    text: `# Questions

A question object holds one \`item\`: a \`prompt\` (Markdown), an \`interaction\`, an optional \`hint\` and an optional \`explanation\` shown once it is answered correctly. A step with \`ask\` naming a question already on its page asks it: the lesson waits there until the learner answers correctly, and the site grades every answer.

- \`{kind: "choice", multiple, options: [{id, text, correct, feedback}]}\`, ${itemLimits.options.min} to ${itemLimits.options.max} options. With \`multiple\` false any correct option is right, with true exactly the correct ones. True or false is a choice of two.
- \`{kind: "textEntry", blanks: [{accepted: […]}]}\`, one entry for each blank of the prompt with the answers it accepts, matched ignoring case, width and trailing punctuation.
- \`{kind: "extendedText", reference}\`, a written answer the learner's tutor judges against the reference.

## Good questions
- Ask at the step the learner can almost take alone.
- Offer the right answer, the most common near miss and one other misunderstanding, all of the same length and form.
- Give every option its own \`feedback\`: why it is right, or what the learner who chose it probably thought and where that goes wrong.
- The page must not show the answer while it asks. Erase it first, or ask about another case.
- One or two stops on a page are enough.`,
  },
  review: {
    about: 'what to look for in the pictures and the checks',
    text: `# Reviewing a lesson

view_page answers a picture of up to ${storyboardLimits.frames} frames of one page: each step as it ends, and one that moves something also halfway through. Look at every page this way before you say you are done.

In each frame ask:
1. Where does the eye go first? Is that what this step is about?
2. Can every word be read? A frame marked in red has words cut off: enlarge the box, shorten the words or start a new page.
3. Does anything touch or cover something it should not? Are labels next to what they name?
4. Is there a large empty area, or is everything in one corner?
5. Halfway through a movement, does the drawing still make sense?
6. Would the step make sense without the sound? Would the narration make sense without the page?

Then read the lesson once as a learner who knows none of it: is each term explained before it is used, does each number come from somewhere, and does each question come before its answer?

If you can start another agent, give it only the objectives and the pictures, ask it for the five worst problems, and fix those. Write the lesson yourself in one piece: lessons split among several writers do not hold together.

What the checks mean: regions_overlap and objects_overlap, boxes that collide; object_unused, an object no step adds; crowded_moment, more than ${lessonCheckLimits.together} objects with words at once; still_narration, a long narration with nothing to look at; text_repeats_voice, a passage the voice is reading; text_brief, text erased before it can be read; answer_shown, the page shows the answer to the question it asks. They are advice: leave one only for a reason.`,
  },
} as const

export const lessonGuideTopics = Object.keys(topics) as (keyof typeof topics)[]
/** Each topic with what it is about, for the tool's description. */
export const lessonGuideIndex = lessonGuideTopics.map(topic => `${topic} (${topics[topic].about})`).join('; ')
export const lessonGuide = (topic: keyof typeof topics) => topics[topic].text
