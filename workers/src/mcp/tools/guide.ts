import {
  boardColors, boardComponents, boardMarks, boardObjectKinds, boardObjectLimits, boxedKind, calloutTones, itemLimits, lessonCheckLimits, lessonPageRatio, modelColors, modelLimits, plotFunctions, plotLimits,
  storyboardLimits,
} from '@testready/shared'
import { motionInstructions } from '../../teaching/lesson-instructions'

/**
 * The colours of a lesson page, which an illustration writes out. They are the theme's (`--board-*`).
 * @internal The tests compare them with it.
 */
export const pageColors = {
  board: '#1f2c28', foreground: '#f1efe6', muted: '#b8c4bd', line: '#4d5f58', panel: '#283833',
  accent: '#f2d35b', blue: '#8ec5ff', green: '#b9d89a', red: '#ff9fb2', violet: '#d4bcff',
} as const
const { foreground: ink, muted, panel, accent, blue, board } = pageColors

/** A battery, a switch and a lamp in one loop, drawn as topic `look` asks: solid, as large as its region, with a part for whatever comes or moves. */
const circuit = `<svg viewBox="0 0 1024 830"><defs><radialGradient id="light"><stop offset="0" stop-color="${accent}" stop-opacity="0.75"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient></defs>`
  + `<path id="wires" d="M160 300V170H360M620 170H830V310M830 530V690H160V540" fill="none" stroke="${muted}" stroke-width="10" stroke-linejoin="round"/>`
  + `<path id="current" d="M160 300V170H830V310M830 530V690H160V540M700 142l28 28-28 28M520 662l-28 28 28 28" fill="none" stroke="${accent}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`
  + `<g id="battery"><rect x="135" y="288" width="50" height="24" rx="6" fill="${muted}"/><rect x="95" y="308" width="130" height="236" rx="18" fill="${panel}" stroke="${ink}" stroke-width="6"/><path d="M98 326q0-15 15-15h94q15 0 15 15v64H98z" fill="${blue}"/><text x="160" y="368" font-size="52" font-weight="700" text-anchor="middle" fill="${board}">+</text><text x="248" y="440" font-size="36" fill="${ink}">Battery</text></g>`
  + `<g id="lamp"><circle cx="830" cy="420" r="108" fill="${panel}" stroke="${ink}" stroke-width="6"/><path d="M830 528V470l-34-44 22-22 12 26 12-26 22 22-34 44" fill="none" stroke="${ink}" stroke-width="7" stroke-linejoin="round"/><text x="696" y="432" font-size="36" text-anchor="end" fill="${ink}">Lamp</text></g>`
  + `<circle id="glow" cx="830" cy="420" r="190" fill="url(#light)"/>`
  + `<g id="switch"><circle cx="360" cy="170" r="16" fill="${ink}"/><circle cx="620" cy="170" r="16" fill="${ink}"/><text x="490" y="248" font-size="36" text-anchor="middle" fill="${ink}">Switch</text></g><rect id="arm" x="350" y="160" width="272" height="20" rx="10" fill="${ink}"/></svg>`
/** A part of the circuit appears as the voice says `said`. */
const shown = (part: string, said: string) => ({ object: 'circuit', part, track: 'opacity', at: { said }, from: 0, to: 1 })

/** A whole short page, of the shape every page has and as well drawn as any should be. A test saves it, so it stays right. */
const examplePage = {
  id: 'switch-page',
  regions: [
    { id: 'title', kind: 'flow', box: { x: 4, y: 3, width: 92, height: 11 } },
    { id: 'drawing', kind: 'figure', box: { x: 2, y: 15, width: 64, height: 83 } },
    { id: 'notes', kind: 'flow', box: { x: 69, y: 20, width: 28, height: 77 } },
  ],
  objects: [
    { id: 'heading', region: 'title', kind: 'heading', text: 'One gap anywhere stops the current' },
    { id: 'circuit', region: 'drawing', kind: 'illustration', box: { x: 0, y: 0, width: 100, height: 100 }, alt: 'A battery, a switch and a lamp joined in one loop of wire', svg: circuit },
    { id: 'gap', region: 'notes', kind: 'control', input: 'slider', text: 'Open the switch', initial: 1, range: [0, 30], unit: '°', decimals: 0, computed: [
      { object: 'circuit', part: 'arm', track: 'rotate', value: '-gap', pivot: [4, 50] },
      { object: 'circuit', part: 'current', track: 'opacity', value: 'max(0, 1 - gap)' },
      { object: 'circuit', part: 'glow', track: 'opacity', value: 'max(0, 1 - gap)' }] },
    { id: 'rule', region: 'notes', kind: 'callout', tone: 'key', text: '**Closed loop:** current flows.\n\n**Any gap:** none flows, anywhere.' },
    { id: 'try', region: 'notes', kind: 'question', item: { prompt: 'The switch is closed, but the wire **after** the lamp comes loose. What does the lamp do?', interaction: { kind: 'choice', multiple: false, options: [
      { id: 'dark', text: 'It goes dark', correct: true, feedback: 'Yes. The gap is in the same loop, so nothing flows.' },
      { id: 'lit', text: 'It stays lit', correct: false, feedback: 'Current does not end at the lamp. It has to come back to the battery.' }] } } },
  ],
  steps: [
    { id: 's1', say: 'A battery can light a lamp, but only through a loop of wire. This loop has a switch in it.', ops: [{ op: 'add', id: 'heading' }, { op: 'add', id: 'circuit' }, { op: 'add', id: 'gap', at: { said: 'a switch' } }],
      cues: [shown('battery', 'A battery'), shown('lamp', 'a lamp'), shown('wires', 'a loop of wire'), shown('switch', 'a switch'), shown('arm', 'a switch')] },
    { id: 's2', say: 'Close the switch. The loop is whole, and the lamp lights at once.', ops: [], cues: [{ object: 'gap', track: 'value', at: { said: 'Close the switch' }, from: 1, to: 0, ease: 'gentle' }] },
    { id: 's3', say: 'Now open it a little. A small gap is enough: the lamp is as dark as with a wide one. Try it yourself.', ops: [{ op: 'add', id: 'rule', at: { said: 'A small gap is enough' } }],
      cues: [{ object: 'gap', track: 'value', at: { said: 'open it a little' }, from: 0, to: 0.3 }] },
    { id: 's4', say: 'Here is another gap, in another place.', ops: [{ op: 'erase', id: 'rule' }, { op: 'add', id: 'try' }], ask: 'try' },
  ],
}

const kinds = (test: (kind: typeof boardObjectKinds[number]) => boolean) => boardObjectKinds.filter(kind => boardComponents[kind].page && test(kind)).join(', ')

/**
 * What an agent reads to do something well, a topic at a time (the `guide` tool): preparing a course, writing questions, and
 * writing a lesson, which has how to work and what makes one teach (`lesson`), how a page is drawn (`look`), then the format by what the lesson needs. Limits and vocabularies come from the shared contract,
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
5. Write one lecture's lesson and let the person look at it. Then write the rest the same way (topics lesson, look, format).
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
3. Read the topics you need here: look and format always; figures for anything drawn; motion for timing and movement; questions for question stops.
4. Write one page (write_lesson), its figure first and complete. Fix every problem it returns, look at it (view_page) and correct the drawing. To correct a page send only what changes (correct_page), never the whole page again. Then add the steps and the movement, look again, name its three worst faults and fix them. Do that at least twice before the next page. Where you have no view_page, answer the questions of topic review from the coordinates.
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
Topic look says how. One thing matters at a time, each colour has one meaning in the whole lesson, and a new idea starts a new page.`,
  },
  look: {
    about: 'how a page is composed and its figure drawn and built up; read it before you draw',
    text: `# How a page looks

A page is judged by its figure. Draw the thing itself, large, solid and finished, not a sketch of it in thin lines.

## Decide the look first
Write four lines for yourself, and hold every page to them:
1. **The figure.** The one drawing the page is about, and what changes in it from step to step. Keep it for the whole page, and carry it to the next when the idea goes on.
2. **The colours.** One for each quantity or part that matters, with that meaning in the whole lesson. Everything else is ink or grey.
3. **The key moment.** The one change to remember, such as the lamp lighting. Keep the page quiet before it, and let nothing else move after it in that step.
4. **The layout.** Where the figure sits, and where words, a control and the question go when they come. A title above, a figure of about 64 by 83 and a flow region of about 28 beside it suit most pages.

Then draw the figure as it stands at its fullest step and look at it, still, until it would do as a printed picture. Movement does not rescue a weak drawing.

## The board
It is dark green, ${pageColors.board}. An illustration that uses its colours belongs with the labels, plots and marks around it: ink ${pageColors.foreground}, grey ${pageColors.muted}, faint line ${pageColors.line}, panel ${pageColors.panel}, yellow ${pageColors.accent}, blue ${pageColors.blue}, green ${pageColors.green}, red ${pageColors.red}, violet ${pageColors.violet}. Marks and traces are yellow, so give yellow to what matters most. A scene with colours of its own (sky, water, skin) takes them, on a background you draw for it with rounded corners, clipped to it.

## Drawing well
- **One illustration as large as its region:** the box 0, 0, 100, 100, and a viewBox of the region's true shape, ${lessonPageRatio * 10} units for each percent of the page's width and 10 for each of its height (64 by 83 is "0 0 1024 830"). A unit is then the same everywhere, and nothing is distorted. What lies outside the viewBox is not seen.
- **Sizes in those units:** names 36 to 46 and no word under 30, since a phone shows the figure at a third of the size; the formula or number that is the point 64 to 110. Outlines 6 to 8, wires, arrows and routes 8 to 12, helping lines 3 to 5. Beside the figure, text is 28 and a heading 50.
- **Fill the space,** with about 60 units of margin. Write the corners down before you draw, so that lines meet, and keep 15 units or more between a word and what it names.
- **Solid shapes.** Give every body a fill: a tint of its colour (fill-opacity 0.2 to 0.6) under a full outline, or a flat colour with a darker one for its shaded side. Round the corners and line ends.
- **A little depth:** a radial gradient behind what glows, a lighter side where light falls. A gradient or filter on a line that is exactly level or upright hides it, unless its gradientUnits or filterUnits are "userSpaceOnUse".
- **Three strengths.** What the step is about is brightest and largest, what it acts on is plain, the rest is grey or faded to a third.

## Building it up
Put everything the page will show into the one illustration. Give an id to the group of each thing that comes, goes, moves or changes, and write what lies on top last.
- **Appear:** a cue on the part, {"object": "figure", "part": "lamp", "track": "opacity", "at": {"said": "a lamp"}, "from": 0, "to": 1}. It is hidden from the start until then. Do not also write opacity="0" on it, which would hide it for good.
- **Grow:** scaleX from the left or scaleY from the bottom, 0 to 1, beside a short opacity cue at the same moment.
- **Draw a slanted line on:** draw it level in a group that turns it, <g transform="translate(200 600) rotate(-37)"><path id="side" d="M0 0H400" …/></g>, and grow the part with scaleX. A trace is something else: it lays yellow over a line already seen, for a path the learner follows.
- **Move:** x and y are percent of the part's own size, up to 100. To move a small part far, add to its group a rectangle with fill="none" as large as the way it goes: the part then has that size, and 100 crosses it.
- **Turn into something else:** draw both, and fade one out before the other fades in, so that their words never lie over each other.
- **Let the learner do it:** where a change follows a quantity, give it to a control's \`computed\` list, and have the narration move the control. The lesson and the learner then drive the same drawing.
- **End on the whole picture,** with its result in large type, so that the last frame alone says what was learned.`,
  },
  format: {
    about: 'pages, regions, objects and steps',
    text: `# Pages, regions, objects and steps

A lesson has any number of pages, shown side by side. A page is a 16:10 board with its own \`regions\`, \`objects\` and \`steps\`. On a phone the regions stack in order, so put them in reading order.

- **Regions** each have an \`id\`, a \`kind\` (figure or flow) and a \`box\` {x, y, width, height} in percent of the page. In a \`figure\` region every object has a \`box\` in percent of the region, so a drawing stays exact. In a \`flow\` region objects stack in order and have no box, and the region scrolls what outgrows it. A control takes about 16 percent of the page's height, and a callout of two short lines about as much.
- **Objects** each have an \`id\` unique in the whole lesson (a repeated one is refused as lesson_id_taken), a \`kind\` and the \`region\` of their page they sit in. Kinds: heading, text (Markdown with $math$, up to ${boardObjectLimits.textChars} characters), label (a few words), callout (Markdown with a \`tone\`: ${calloutTones.join(', ')}), rectangle, ellipse, line, arrow, path, plot, illustration, model, image, animation, control, readout, scenario and question. ${kinds(boxedKind)} belong in figure regions. Colours are ${boardColors.join(', ')}. Any object may carry \`lang\` when it differs from the lesson's, \`alt\` (up to ${boardObjectLimits.altChars} characters) and \`cites\`, up to ${boardObjectLimits.cites} sections it draws on, each {materialId, revision, sectionId}, which learners open beside it.
- **Steps** say their narration (\`say\`, read aloud) while their \`ops\` \`add\`, \`emphasize\` (with \`mark\`: ${boardMarks.join(', ')}) or \`erase\` objects of their page by id, each at a moment of what the step says when it carries \`at\` (topic motion). An object is added before it is marked or erased. An object no step adds is never seen.
- \`say\` is what the voice says and \`caption\` what the learner reads under the page, when the two are written differently.
- **Size of words.** In a figure region a heading's box needs about 12 percent of the page's height a line, and a label's about 7. Words that outgrow their box are cut: view_page marks them.
- **Math** is TeX in $…$ or $$…$$ (KaTeX, with \\ce{} for chemistry). The lesson's optional \`macros\` define commands for all its formulas. \\Large and \\textcolor{…}{…} work. Wrap one term as \\htmlData{part=name}{…} to mark it alone, with \`part: "name"\` on emphasize.
- **Bold, not headings, in text.** A Markdown heading inside a text or callout is smaller than the words around it: write the name in bold.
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
- **Illustration.** \`alt\` and \`svg\`: a viewBox with shapes, groups, text and use, and in defs the gradients, patterns, clip paths, masks, filters, markers and symbols they refer to by local url(#id) or href="#id". No style attributes, style sheets, scripts, SVG animation, or external or embedded files. Give each part you will mark or move an id on its shape, group or text: \`emphasize\` with \`part\` marks it, and a cue or binding with \`part\` moves it. Draw one illustration with several named parts instead of many loose shapes. Topic look says how to draw it well and build it up. Mark a shape, not a group with words in it, which the mark would run over.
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

On an illustration or an image, a cue, a binding or an entry of \`computed\` with \`part\` moves that part alone: x, y and pivot are then percent of the part's own bounds, and scale works from their middle. \`focus\` takes whole objects only: to bring out a part, fade the others or mark it. What \`computed\` sets holds while its control is on the board: before it is added and after it is erased, the parts stand as they are drawn.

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

view_page answers a picture of up to ${storyboardLimits.frames} frames of one page: each step as it ends, and one that moves something also halfway through its longest movement. Look at every page this way before you say you are done, and again after you corrected it.

In each frame ask:
1. Where does the eye go first? Is that what this step is about?
2. Can every word be read? A frame marked in red has words cut off: enlarge the box, shorten the words or start a new page. For a box, correct_page takes {"objects": [{"id": …, "box": {…}}]}, and for a word or a line of a drawing, replace.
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
