import {
  boardColors, boardComponents, boardMarks, boardObjectKinds, boardObjectLimits, boxedKind, calloutTones, itemLimits, lessonCheckLimits, modelColors, modelLimits, plotFunctions, plotLimits,
  storyboardLimits,
} from '@testready/shared'
import { motionInstructions } from '../../teaching/lesson-instructions'

/** A whole short page, of the shape every page has. A test saves it, so it stays right. */
const examplePage = {
  id: 'switch-page',
  regions: [
    { id: 'title', kind: 'flow', box: { x: 3, y: 3, width: 94, height: 12 } },
    { id: 'drawing', kind: 'figure', box: { x: 3, y: 17, width: 58, height: 80 } },
    { id: 'notes', kind: 'flow', box: { x: 64, y: 17, width: 33, height: 80 } },
  ],
  objects: [
    { id: 'heading', region: 'title', kind: 'heading', text: 'What a switch does' },
    { id: 'wire', region: 'drawing', kind: 'line', box: { x: 5, y: 58, width: 40, height: 4 }, points: [0, 50, 100, 50], color: 'ink' },
    { id: 'arm', region: 'drawing', kind: 'line', box: { x: 45, y: 58, width: 50, height: 4 }, points: [0, 50, 100, 50], color: 'yellow' },
    { id: 'arm-name', region: 'drawing', kind: 'label', box: { x: 45, y: 66, width: 30, height: 9 }, text: 'Switch', color: 'yellow' },
    { id: 'rule', region: 'notes', kind: 'callout', tone: 'key', text: '**Open** means no path, so no current.' },
    { id: 'open', region: 'notes', kind: 'control', input: 'slider', text: 'Open the switch', initial: 0, range: [0, 40], unit: '°', bindings: [{ object: 'arm', track: 'rotate', from: 0, to: -40, pivot: [0, 50] }] },
    { id: 'try', region: 'notes', kind: 'question', item: { prompt: 'The switch is open. What does the lamp do?', interaction: { kind: 'choice', multiple: false, options: [
      { id: 'dark', text: 'It is dark', correct: true, feedback: 'Yes. The path is broken.' },
      { id: 'dim', text: 'It is dim', correct: false, feedback: 'A broken path carries nothing, not a little.' }] } } },
  ],
  steps: [
    { id: 's1', say: 'A switch is a piece of the path that can move.', ops: [{ op: 'add', id: 'heading' }, { op: 'add', id: 'wire' }, { op: 'add', id: 'arm' }, { op: 'add', id: 'arm-name', at: { said: 'A switch' } }] },
    { id: 's2', say: 'When it opens, the path is broken. Move it yourself.', ops: [{ op: 'add', id: 'open' }, { op: 'emphasize', id: 'arm-name', mark: 'highlight', at: { said: 'it opens' } }, { op: 'add', id: 'rule', at: { said: 'the path is broken' } }],
      cues: [{ object: 'open', track: 'value', at: { said: 'it opens' }, until: { said: 'broken', edge: 'end' }, from: 0, to: 1 }] },
    { id: 's3', say: 'Now think of a lamp on this path.', ops: [{ op: 'erase', id: 'rule' }, { op: 'add', id: 'try' }], ask: 'try' },
  ],
}

const kinds = (test: (kind: typeof boardObjectKinds[number]) => boolean) => boardObjectKinds.filter(kind => boardComponents[kind].page && test(kind)).join(', ')

/**
 * What an agent reads to do something well, a topic at a time (the `guide` tool): preparing a course, writing questions, and
 * writing a lesson, which has how to work and what makes one teach (`lesson`), then the format by what the lesson needs. Limits and vocabularies come from the shared contract,
 * so the guide never says otherwise than the schema that checks a save. It holds craft, never a site's own policy.
 */
const topics = {
  course: {
    about: 'preparing a course from its materials, and changing one',
    text: `# Preparing a course

A course holds study materials, learnings (paths of modules and lectures), practice sets and exams. Everything you save is a draft. Learners see it once it is published.

## Order of work
1. Look first (list, to prepare): the course may hold some of it already. Change what is there instead of adding a second one.
2. Read the materials (search_materials, read_material). What you write rests on them. If there are none, ask the person for some, or say that you write from general knowledge.
3. Agree on a plan with the person: who learns, what they can do afterwards, the modules, a line for each lecture, what is practised. Write nothing large before they agreed.
4. Create the course if it is new, the learning, its modules, and its lectures with objectives and the sections they rest on.
5. Write one lecture's lesson and let the person look at it. Then write the rest the same way (topics lesson, format).
6. Write practice sets, then exams that draw on them (topic practice). An exam and a lecture's checkpoint can only use a set that is published.
7. Say what is ready and what is missing. Publish when the person asks: materials first, since lectures cite published ones, then practice sets, the learning's parts, exams, and the course last.

## Changing something
Open it, change what was asked and leave the rest, and save at the revision you read. If it moved on meanwhile you are told how it is now: put your change into that.

## What makes a good course
- Objectives say what someone can do: "size a conductor for a given load", not "conductors".
- A lecture teaches one thing in ten to twenty minutes. A module is a few lectures that belong together.
- Each lecture is followed by practice of what it taught, and later ones use it again.`,
  },
  practice: {
    about: 'questions for practice sets and exams',
    text: `# Practice sets and exams

A practice set is a list of questions on one subject. Learners practise it, a lecture's checkpoint takes some of its questions, and exams draw from it at random.

A question is {item: {prompt, interaction, hint, explanation}}. The interaction has the same forms as in a lesson: read topic questions for them and for what makes a question good.

- Take each question from something the materials say, and check the right answer against them. Work every calculation twice.
- Ask for a decision or a result, not for a sentence remembered. No two questions of a set test the same thing in the same way.
- Where the materials have questions of their own, keep what one tests and how hard it is, and change the case and its numbers. Never copy one.
- Give every option its \`feedback\`, and the question an \`explanation\` that says why the answer is right and names the rule or section.
- Each wrong option is one particular mistake: the wrong rule or table, a condition misread, a slip in the sum. Never "all of the above", and never one that is longer or more careful than the rest.
- Cover the objectives evenly, from plain to hard, and keep one subject to a set, so an exam can draw so many questions from each.
- Mark a set for exams only (\`examOnly\`) when its questions must not be seen before.

An exam names its minutes, the percent that passes, and how many questions it draws from each set. Allow a minute or two for a question, more for a calculation.`,
  },
  lesson: {
    about: 'writing a lesson: how to work, and what makes one teach; read it before any page',
    text: `# Writing a lesson

A lesson is a board built up in steps while a voice explains it. The learner sets the pace, answers questions, moves controls and can ask a tutor. It is not a video and not a document.

## How to work
1. Read the learning (open) and the sections you will teach from (read_material). Take facts, terms and numbers from them and cite them.
2. Plan before you write: the lecture's objectives, one page for each idea, the steps of each page, and where the learner answers. If a person is with you, show them the plan first.
3. Read the topics you need here: format always; figures for anything drawn; motion for timing and movement; questions for question stops.
4. Write one page (write_lesson), fix every problem it returns, and look at it (view_page). Correct what you see, then write the next page.
5. When all pages are good, run check_lesson over the whole lesson, then prepare_narration until nothing remains. Publishing is the person's decision.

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

- **Regions** each have an \`id\`, a \`kind\` (figure or flow) and a \`box\` {x, y, width, height} in percent of the page. In a \`figure\` region every object has a \`box\` in percent of the region, so a drawing stays exact. In a \`flow\` region objects stack in order and have no box, and the region scrolls what outgrows it. A common page is a figure of about 60 by 90 beside a flow region of about 35 by 90.
- **Objects** each have an \`id\` unique in the whole lesson (a repeated one is refused as lesson_id_taken), a \`kind\` and the \`region\` of their page they sit in. Kinds: heading, text (Markdown with $math$, up to ${boardObjectLimits.textChars} characters), label (a few words), callout (Markdown with a \`tone\`: ${calloutTones.join(', ')}), rectangle, ellipse, line, arrow, path, plot, illustration, model, image, animation, control, readout, scenario and question. ${kinds(boxedKind)} belong in figure regions. Colours are ${boardColors.join(', ')}. Any object may carry \`lang\` when it differs from the lesson's, \`alt\` (up to ${boardObjectLimits.altChars} characters) and \`cites\`, up to ${boardObjectLimits.cites} sections it draws on, each {materialId, revision, sectionId}, which learners open beside it.
- **Steps** say their narration (\`say\`, read aloud) while their \`ops\` \`add\`, \`emphasize\` (with \`mark\`: ${boardMarks.join(', ')}) or \`erase\` objects of their page by id, each at a moment of what the step says when it carries \`at\` (topic motion). An object is added before it is marked or erased. An object no step adds is never seen.
- \`say\` is what the voice says and \`caption\` what the learner reads under the page, when the two are written differently.
- **Size of words.** In a figure region a heading's box needs about 12 percent of the page's height a line, and a label's about 7. Words that outgrow their box are cut: view_page marks them.
- **Math** is TeX in $…$ or $$…$$ (KaTeX, with \\ce{} for chemistry). The lesson's optional \`macros\` define commands for all its formulas. Wrap one term as \\htmlData{part=name}{…} to mark it alone, with \`part: "name"\` on emphasize.
- **What lasts.** An object stays until a step erases it, with its marks and wherever cues have moved it. Objects may share a place in turn, one erased before the next is added. A question, control or readout may also sit in a figure region, with a box. A question with three options needs about two thirds of the page's height in a column a third of its width.

A page has these keys and no others. This one is whole:

\`\`\`json
${JSON.stringify(examplePage)}
\`\`\``,
  },
  figures: {
    about: 'drawings, illustrations, plots, 3D models, images and animations',
    text: `# Figures

Choose the simplest that shows the idea: an illustration for a thing or a circuit, a plot for a relation, a model for what must be seen from more than one side, an image for what must look real, an animation for a movement too rich for cues.

- **Shapes.** rectangle and ellipse fill their box. line and arrow have \`points\`, x, y pairs in percent of their box. path has \`d\` in its box's own 0–100 coordinates (up to ${boardObjectLimits.pathChars} characters). They carry no words: put a label beside them.
- **Illustration.** \`alt\` and \`svg\`: a viewBox with shapes, groups, text and use, and in defs the gradients, patterns, clip paths, masks, filters, markers and symbols they refer to by local url(#id) or href="#id". No style attributes, style sheets, scripts, SVG animation, or external or embedded files. Give each part you will mark or move an id on its shape, group or text: \`emphasize\` with \`part\` marks it, and a cue or binding with \`part\` moves it. Draw one illustration with several named parts instead of many loose shapes, and draw it on a dark board: use light or saturated strokes.
- **Plot.** \`x\` is the [from, to] range it shows and \`y\` optionally fixes the other axis; \`xLabel\` and \`yLabel\` name them and \`grid\` draws a grid. \`graphs\` (up to ${plotLimits.graphs}) are functions {fn, color} of x, such as "x^2 - 1" or "sin(2 pi x)" (numbers, x, pi, e, + - * / ^, brackets and ${plotFunctions.join(', ')}; up to ${plotLimits.expressionChars} characters), or point sets {points: [[x, y], …], color, joined} (up to ${plotLimits.points} points). A page's functions, and one call's, hold at most ${plotLimits.saveExpressionChars} characters together (more is refused as plot_expressions_too_long).
- **Model.** A 3D thing the learner turns round, made of simple shapes. Use it when depth is the point: what is behind or inside, how parts fit, which way something turns. When one side shows it all, draw an illustration, which is clearer. Shapes suit machines, circuits, solids, crystals and molecules, not hearts or leaves.
  - Lengths are in any unit you like, as the model is fitted to its box: x runs to the right, y up and z towards the reader. Numbers stay within ${modelLimits.coordinate} of the middle.
  - \`parts\` (up to ${modelLimits.parts}) are what learners can name: {id, text, shapes}, with \`text\` the name they see. With \`turns\` {axis: "x", "y" or "z", about: [x, y, z]} a part can turn about the line through that point (the middle when left out; place the whole model so that its lines run along x, y or z), and with \`slides\` [x, y, z] it can slide that far.
  - \`shapes\` (up to ${modelLimits.shapes} in a model), each with a \`color\` (${modelColors.join(', ')}): {shape: "box", size: [width, height, depth], at, turn: [x, y, z] in degrees}; {shape: "ball", radius, at}; {shape: "rod", radius, from, to}, a cone when \`tip\` gives its radius at the end, 0 for a point; {shape: "ring", radius, bar: the radius of its bar, at, axis}; {shape: "plate", outline: [[x, y], …], thickness, at, axis it faces along}. An \`at\` is the middle of the shape.
  - \`views\` (up to ${modelLimits.views}) are places to look from, {id, text, yaw, tilt}: from straight ahead, \`yaw\` degrees round it to the right and \`tilt\` degrees up, from -90 to 90. It opens at the first. Choose views where no part hides the one you talk about.
  - Give it at least half the page. Build it from few parts, each of one colour. Learners turn it and choose parts by name without any help from you: a button for each part and view stands under it, within its box, so keep their names to a word or two and leave room for two rows.
  - A small one, whose lid opens with \`rotate\` from 0 to 100:

\`\`\`json
{"id": "box", "kind": "model", "region": "figure", "box": {"x": 0, "y": 0, "width": 100, "height": 100}, "alt": "A wooden box with a lid and a ball inside", "parts": [{"id": "walls", "text": "Walls", "shapes": [{"shape": "box", "size": [4, 2, 0.2], "at": [0, 1, -1.4], "color": "wood"}, {"shape": "box", "size": [0.2, 2, 3], "at": [-1.9, 1, 0], "color": "wood"}, {"shape": "box", "size": [0.2, 2, 3], "at": [1.9, 1, 0], "color": "wood"}]}, {"id": "ball", "text": "Ball", "shapes": [{"shape": "ball", "radius": 0.7, "at": [0, 0.7, 0], "color": "red"}]}, {"id": "lid", "text": "Lid", "turns": {"axis": "x", "about": [0, 2, -1.5]}, "shapes": [{"shape": "box", "size": [4, 0.2, 3], "at": [0, 2.1, 0], "color": "brass"}]}], "views": [{"id": "corner", "text": "Corner", "yaw": 30, "tilt": 25}, {"id": "above", "text": "Above", "yaw": 0, "tilt": 80}]}
\`\`\`
- **Image.** \`media\` is an id from add_lesson_media, or of an image people uploaded to the lecture; \`alt\` describes it, or \`decorative: true\`. It can name \`parts\` of what it shows, each {id, text naming it, shape: rectangle or ellipse, box in percent of the image}; a part shows while a step marks it or a cue presents it.
- **Animation.** A Lottie file's \`media\` from add_lesson_media, described like an image, in a figure region. Its \`value\` track is its playhead, 0 its first frame and 1 its last, which a cue plays and a control scrubs. Without either it plays at its own speed, again and again with \`loop: true\`.`,
  },
  motion: {
    about: 'timing to the narration, movement, controls and scenarios',
    text: `# Timing, movement, controls and scenarios

${motionInstructions('authored')}

On an illustration or an image, a cue or a binding with \`part\` moves that part alone.

A model's parts move as they say: \`rotate\` turns one that \`turns\`, in degrees about its own line and without a pivot, clockwise as seen from the end its axis points to (from the right for x, from above for y, from the reader for z); \`value\` slides one that \`slides\`, from 0 where it stands to 1; \`opacity\` fades any, to look inside. Mark a part as you name it (emphasize with \`part\`), and the others step back until the step ends. Marks in one step add up, so to turn from one part to the next, start a step. A cue {"object": id, "track": "view", "at": moment, "to": view id} goes to look from there. The learner can turn the model at any time, so say what to look for, not where on the page it is. Trace only a line, polyline or path.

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
- \`{kind: "textEntry", blanks: [{accepted: […]}]}\`, one entry for each blank, in order, with the answers it accepts. The learner types them below the prompt, so write a blank there as ___. Answers are matched ignoring case, width and trailing punctuation.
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

view_page answers a picture of up to ${storyboardLimits.frames} frames of one page: each step as it ends, and one that moves something also halfway through its longest movement. Look at every page this way before you say you are done.

In each frame ask:
1. Where does the eye go first? Is that what this step is about?
2. Can every word be read? A frame marked in red has words cut off: enlarge the box, shorten the words or start a new page.
3. Does anything touch or cover something it should not? Are labels next to what they name?
4. Is there a large empty area, or is everything in one corner?
5. Halfway through a movement, does the drawing still make sense? In a model, is what the step names in sight, and does everything meet where it should?
6. Would the step make sense without the sound? Would the narration make sense without the page?

Then read the lesson once as a learner who knows none of it: is each term explained before it is used, does each number come from somewhere, and does each question come before its answer?

If you can start another agent, give it only the objectives and the pictures, ask it for the five worst problems, and fix those. Write the lesson yourself in one piece: lessons split among several writers do not hold together.

What the checks mean: regions_overlap and objects_overlap, boxes that collide; object_unused, an object no step adds; crowded_moment, more than ${lessonCheckLimits.together} objects with words at once; still_narration, a long narration with nothing to look at; text_repeats_voice, a passage the voice is reading; text_brief, text erased before it can be read; answer_shown, the page shows the answer to the question it asks. They are advice: leave one only for a reason.`,
  },
} as const

export const guideTopics = Object.keys(topics) as (keyof typeof topics)[]
/** Each topic with what it is about, for the tool's description. */
export const guideIndex = guideTopics.map(topic => `${topic} (${topics[topic].about})`).join('; ')
export const guide = (topic: keyof typeof topics) => topics[topic].text
