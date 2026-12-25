# Using TestReady

This guide is for the people who run and use a TestReady site: owners, staff and learners. A new site starts empty.
Staff build its content in the **manager workspace**, which they open from the header (from the account menu on phones).
Learners use the pages in the top navigation (a bottom bar on phones): **Exams**, **Learning**, **Practice**,
**Practice records**, and **Generate** or **Search** when granted. Each account's own preferences are under
**Settings** in the account menu.

To deploy a site and create its first owner, follow [DEPLOYMENT.md](DEPLOYMENT.md).

- [People and access](#people-and-access)
- [Collections and content](#collections-and-content)
- [Learnings](#learnings)
- [Practice and exams](#practice-and-exams)
- [Your own boards and learnings](#your-own-boards-and-learnings)
- [AI settings](#ai-settings)
- [Tutor records and privacy](#tutor-records-and-privacy)
- [Connect an agent](#connect-an-agent)
- [Languages](#languages)
- [Limits and quotas](#limits-and-quotas)

## People and access

### Invite people

Invite a learner under **People → Users** with **Invite person**. Give their name, an optional email and their
groups, then send them the one-time link TestReady shows once. They open it and create a passkey, which activates the
account; after that they sign in with the passkey. Staff find accounts by name, email or ID.

People can also sign in with a Google, Microsoft or other OpenID Connect account they have linked, and the owner can let
people register this way. See [Sign-in with Google or Microsoft](DEPLOYMENT.md#sign-in-with-google-or-microsoft).

### Grant permissions

- Grant learning permissions directly on an account, or through **People → Learner groups**, before or after the
  person joins. Access combines direct grants with the grants of every group the account belongs to. The account
  editor shows both the direct and the inherited grants.
- New accounts start without protected learning permissions.
- A site owner can grant or remove the manager role. Owners give managers site-wide access, group assignments or
  collection assignments with staff presets or individual grants.
- **Generate** and **Search** appear in the navigation when the account can generate questions or search the catalog.
  Each tutor needs its own additional grant.
- Access changes apply to the next API request. People refresh the page to see their updated navigation.

### Suspend, recover or delete an account

- **Suspend:** to offboard a learner, verify their TestReady account ID and suspend the account under **People
  → Users** in the manager workspace. Suspension revokes its sessions and blocks new ones.
- **Recover:** a learner who lost every passkey gets a **Recovery link** from staff with account recovery.
- **Delete:** for a verified data deletion request, record the account ID in a restricted recovery log outside the
  database. Then, as the owner, open the account under **People → Users** and choose **Delete account**.
  - Deletion is permanent and audited. Owner accounts and your own account can't be deleted.
  - The account's passkeys, sessions, grants, group memberships, practice history, own learnings, boards (their own and
    those on lectures), materials, progress, tutor conversations, tutor records and saved run content are deleted with it.
  - Staff learnings are collection content, so they stay.
  - After restoring a backup, revoke the restored sessions and reapply the logged deletions before opening the API.

To create or recover the site owner, see [Hand over or recover the owner](DEPLOYMENT.md#hand-over-or-recover-the-owner).

## Collections and content

A collection holds the resources for one exam: its study materials, practice sets and exams.

### Create a collection and its practice sets

1. Under **Collections**, create a collection, choose its audience and save it.
2. Create a practice set, preview its questions, save its draft, and publish the saved version.
3. Publish the collection to make its sets available to the chosen audience.

A collection's **Free preview** tab can show chosen items to preview groups, such as people who registered themselves.

A practice set holds any number of questions. A question can show an image, stored privately, with a short description
that screen readers and the tutor read instead.

Turn on **Exams only** for a set whose questions learners should first meet in a mock exam. Once it is published that
way, only the collection's exams draw from it: learners do not find it in Practice or Search, the tutor does not read
it, and it cannot be a lecture's checkpoint or a free preview's practice set. In an import file, add
`"examOnly": true` beside the title.

### Import a question bank

To bring in an existing bank, choose **Import from file** and select a JSON file:

```json
{
  "title": "Bank 1",
  "questions": [
    { "item": { "prompt": "Refer to the image. What does point X show?",
        "interaction": { "kind": "choice", "options": [
          { "text": "Wet insulation", "feedback": "Wet insulation stays low as the test runs." },
          { "text": "Dry insulation", "correct": true } ] },
        "explanation": "Why dry insulation is right." },
      "image": { "data": "data:image/png;base64,iVBORw0…", "description": "Insulation resistance rising over 10 minutes" } },
    { "item": { "prompt": "The unit of resistance is the ___.",
        "interaction": { "kind": "textEntry", "blanks": [{ "accepted": ["ohm", "Ω"] }] } } }
  ]
}
```

Each question is one **item**, the one model of a question across TestReady (practice sets, exams, checkpoints and the
questions inside lessons): a `prompt` in Markdown, an `interaction`, and an optional `hint` and `explanation`.

- `choice` offers 2 to 26 `options` (labelled A to Z), each with its `text`, whether it is `correct`, and optional `feedback` the learner
  reads when they choose it. With `multiple` unset the learner chooses one, and any correct option is right; with
  `"multiple": true` they choose several, and must choose exactly the correct ones. True or false is a choice of two.
- `textEntry` lists, for each blank of the prompt, the answers it `accepted`; a typed answer matches regardless of case,
  full-width letters, spacing and trailing punctuation.
- `extendedText` gives a `reference` answer; the learner's assigned model judges a written answer against it.
- The browser checks every question before anything is saved and names the question number of each problem; it lists
  the first 10 problems and how many more there are.
- The import saves a draft for you to review before publishing.

### Add study materials

Under a collection, open **Study materials** and select **Add study material**.

1. Import a file, or type its sections. The browser reads the file into sections by its own structure, however long it
   is:
   - A PDF page by page, keeping its lines and paragraphs. When some pages have no text (a scan), TestReady offers to
     recognize their text on your device, in the site's content language; declining imports the other pages.
   - Markdown, HTML, Word, OpenDocument and EPUB documents by their headings, each section named by its path of
     headings, with tables as Markdown tables, equations as LaTeX and images noted by their alt text.
   - A presentation slide by slide in the deck's order, each slide with its speaker notes (hidden slides are kept and
     marked hidden).
   - A workbook's or CSV file's rows in ranges, each under the sheet's header row; plain text, JSON and XML in passages
     of whole paragraphs or records.

   When the site has transcription (**AI → Models**), audio and video files are offered too, of any length. The browser
   cuts the sound into clips of at most a minute, each at a quiet moment, and sends them for transcription a few at a
   time, showing how far it has got; each clip with speech becomes a section starting at its moment. Without
   transcription, audio and video are refused. Any file may be as large as the site's largest upload (see
   [Limits and quotas](#limits-and-quotas)).

   Each section's **Text format** is Markdown (with tables and LaTeX math) or plain text shown as written. An import sets
   it by the file's format (plain for a PDF, plain text, JSON, XML and transcripts), and you can change it.
   You can also paste a whole chapter into a section. When you save, the editor splits long text into sections,
   keeping the locator and format on each part. Review the breaks before publishing, especially in Markdown tables.
2. Enter the source title and any edition or original HTTPS link, and choose the practice sets that should use it.
3. Review the sections, save the draft, and publish the material.

The imported file is kept as the material's original; importing another replaces it and its sections, and **Remove the
original** takes it off. Learners read the original on the material's page and on their boards: a PDF page by page, a
presentation slide by slide as the deck lays it out, a recording in a player from a section's moment, and other formats
by section. Each section stays searchable and citable, and a citation or a question to the tutor about a slide finds the
slide's text. The browser draws a deck's slides itself, so a slide drawn imperfectly (an unusual chart or effect) can be
checked against the original with **Open the original**; slides never run scripts or follow links.

Learners find a material only once its collection is published too. A collection may contain study materials without
practice sets.

### Review and archive

Use **Audit history** to review changes. Archiving a collection removes it from the learner catalog. Existing attempts
stay in learners' records and data downloads with their original question versions recorded. Opening an attempt requires a live collection.

## Learnings

A **learning** turns a collection into a course: a description, the material sections it draws on, a teaching guide for
the tutor, and a syllabus of modules and lectures. One collection can hold several learnings, such as a full course and a
short exam-week roadmap.

### Build a learning

In the collection's **Learnings** tab, choose **New learning** and open it in the learning editor. Write the syllabus
of modules and lectures there, or let a [connected agent](#connect-an-agent) draft it.

Each lecture teaches one **lesson**: a board its author builds up in steps, under the lecture's title. A lesson has
pages, shown side by side in a row. Each page has regions: a figure region places its objects at positions, and a flow region stacks them in order.
Objects are headings and Markdown text (both with math), labels, callouts, drawings (rectangles, ellipses, lines, arrows and
paths), plots, images, illustrations, animations, controls, scenarios and questions, coloured from one palette: ink, yellow, green, blue, red and violet. A question holds one
item, written as in a [practice set file](#import-a-question-bank). Each page has its own steps; a step adds, emphasizes
(underline, circle or highlight) or erases objects of its page while its narration plays. A step can ask one of its
page's questions (its `ask`); the lesson then waits until the learner answers it correctly. TestReady grades each
answer and shows your feedback for it.
The [lesson format](packages/shared/src/lesson.ts) and the [board objects](packages/shared/src/board-object.ts) it places
define every field and limit.

A plot sits in a figure region and draws graphs on one pair of axes: `x` is the range it shows, `y` fixes the other axis
(without it, the plot fits its graphs), `xLabel` and `yLabel` name the axes and `grid` draws a grid. Each graph is a
function of `x` or a set of points, in a palette colour (blue by default):

```json
{ "id": "growth", "region": "figure", "box": { "x": 0, "y": 0, "width": 100, "height": 100 },
  "kind": "plot", "x": [0, 4], "xLabel": "turns ratio", "yLabel": "voltage", "grid": true,
  "graphs": [
    { "fn": "2 x", "color": "green" },
    { "points": [[1, 2], [2, 4], [3, 6]], "color": "red", "joined": false }
  ] }
```

An expression is arithmetic of `x`: numbers, `pi`, `e`, `+ - * / ^`, brackets, and the functions sin, cos, tan, asin,
acos, atan, sinh, cosh, tanh, exp, log (natural, or `log(x, base)`), log10, log2, sqrt, cbrt, abs, floor, ceil, round,
sign, min and max. Where a function has no value (`sqrt(x)` below zero) its curve has a gap. The [plot
limits](packages/shared/src/plot.ts) bound its expressions, graphs and points.

#### Animate a figure or let the learner operate it

Use **Import lesson file** to try the [holding circuit lesson](packages/shared/tests/fixtures/holding-circuit.lesson.json)
in a draft. On step two, watch the contact close and follow the highlighted path. On step three, choose **Add fault**,
then **Press START** and **Release START**. Compare the result with the same sequence after **Clear fault**.
This is a simplified illustration of two parallel paths. It omits the supply, stop circuit and protective devices.

For motion alone, add a `cues` array to a step. This step highlights a path already on the page.

```json
{ "id": "follow", "say": "Follow the lower branch.", "ops": [],
  "cues": [{ "object": "wire", "track": "trace", "at": { "said": "the lower branch" }, "from": 0, "to": 1 }] }
```

It starts when the voice says "the lower branch" and ends with that phrase. An operation takes an `at` too, so an object
can appear, or be marked, as it is named: `{ "op": "add", "id": "lamp", "at": { "said": "the lamp" } }`.

- Copy the phrase exactly from `say`. Add `"nth": 2` for the second time it is said, or `"edge": "end"` for when it is over.
- `until` ends a movement at another phrase.
- Write `say` as it is spoken, without symbols, units or long numbers: "twelve point five percent". Put the written form
  in `caption`, which learners read.
- A number from 0 to 1 also works, as a share of the step. Use one way or the other in a step.
- List a step's operations in the order they happen.

To point at one thing on a full page, give the step a `focus`. Everything else steps back from that moment to the end of
the step, and comes forward when the learner moves something:
`"focus": [{ "objects": ["lamp"], "at": { "said": "the lamp" } }]`. An entry with no objects ends it earlier.

Moves, turns and growth start and stop gently. Add `"ease": "steady"` for one speed. The **Narration** card says when some
moments are estimated, because the site's speech provider gives no word times for the language. Silent steps use reading time.
Keep intervals on each track in order without overlap. The figure holds its final pose until another cue changes it
or the step erases the object. What first fades in from `opacity` 0 is hidden until then. Reduced motion shows the settled pose. Use words to explain changes that matter.

| Track | Values |
| --- | --- |
| `x`, `y` | Translation in percent of the object's own width or height, from −100 to 100 |
| `rotate` | Degrees from −3600 to 3600, optionally around a `pivot` given as two percentages, default `[50, 50]` |
| `scale`, `opacity` | Size factor from −8 to 8, where a negative one mirrors, or opacity from 0 to 1 |
| `scaleX`, `scaleY` | Width from the left or height from the bottom, factor from −8 to 8. A rotation pivot sets the shared origin when combined. |
| `trace` | Fraction of a line, arrow or path to highlight, from 0 to 1 |
| `value` | A slider or switch position from 0 to 1. Switches turn on at 0.5. |
| `state` | An available destination state of a scenario. Give only `object`, `track`, `at` and `to`. |
| `view` | One of a [model's](#show-something-in-3d) views, as `to` |

To let learners rotate a drawing called `arm`, place this object in a flow region called `notes`.
Add both objects in the same step or add the arm first.

```json
{ "id": "angle", "kind": "control", "region": "notes", "text": "Turn the arm",
  "input": "slider", "initial": 0,
  "bindings": [{ "object": "arm", "track": "rotate", "from": 0, "to": 90, "pivot": [0,50] }] }
```

Use `input: "switch"` for two positions. To demonstrate the movement, animate the control's `value`.
Each binding drives one property of a visible drawing, label, plot, image or illustration in a figure on that page.
While the control is visible, it owns that property. Erase it before or alongside its target.

#### Let learners take hold of things, and show the numbers behind them

Add `"drag": true` to a binding that turns or moves a whole object (`rotate`, `x` or `y`), and learners can pull the
object itself. The control stays on the page. It shows the value, and people who use a keyboard move it there.

Give the control a `range`, and it stands for a quantity that the rest of the page can calculate with, by the control's `id`:

```json
[
  { "id": "ohms", "kind": "control", "region": "notes", "text": "Resistance", "input": "slider", "initial": 0.5,
    "range": [10, 100], "unit": "Ω", "bindings": [] },
  { "id": "amps", "kind": "readout", "region": "notes", "text": "Current", "value": "12 / ohms", "unit": "A", "decimals": 2 },
  { "id": "law", "kind": "plot", "region": "figure", "box": { "x": 5, "y": 5, "width": 90, "height": 80 },
    "x": [10, 100], "y": [0, 1.3], "xLabel": "Ω", "yLabel": "A",
    "graphs": [{ "fn": "12 / x" }, { "at": ["ohms", "amps"], "color": "red", "drag": true }] }
]
```

- A `readout` shows a number the page works out. Later expressions can use it by its `id` too.
- An `at` graph is a point that stands where two expressions put it. With `drag` learners pull it along each axis that is
  the name of a control and nothing else.
- When something does not follow the slider evenly, list it under the control's `computed`:
  `{ "object": "arrow", "track": "scaleY", "value": "amps / 1.2" }`, in the track's own units.
- Names use letters, digits and `_`. Expressions take the arithmetic and functions of plots. Angles are in radians, so
  write `sin(angle pi / 180)` for degrees.
- Everything an expression names is on the board while it is used, and a plot that names quantities has its own `y`.

The sample course's lesson *How a turning coil makes electricity* uses all of these.

For actions that depend on earlier choices, use a `scenario`. Its first state is the starting point. Each state has
an `id`, a description in `text` and a list of `actions` with button text and a destination `to`. Each binding
adds a `when` list of state IDs. It uses `to` in those states and `from` in all others.
See the [shared limits and track definitions](packages/shared/src/lesson-motion.ts).

Operating a control pauses playback. **Reset** with the control's name restores it to the paused demonstration.
Play resumes the explanation. Replaying or moving to a step clears local experiments.
A downloaded lesson file includes the authored controls and cues. Import it into TestReady to play it again.

#### Show something in 3D

Use a `model` for something learners should turn round and look into: how parts fit, what is behind, which way something
turns. When one side shows it all, an illustration is clearer. A model is made of simple shapes, so it suits machines,
circuits, solids and molecules, and not a heart or a leaf.

```json
{ "id": "hinge", "kind": "model", "region": "figure", "box": { "x": 0, "y": 0, "width": 100, "height": 100 },
  "alt": "A door on a hinge",
  "parts": [
    { "id": "post", "text": "Post", "shapes": [
      { "shape": "rod", "radius": 0.15, "from": [0, 0, 0], "to": [0, 4, 0], "color": "steel" }] },
    { "id": "door", "text": "Door", "turns": { "axis": "y" }, "shapes": [
      { "shape": "box", "size": [2.4, 3.6, 0.15], "at": [1.4, 2, 0], "color": "wood" }] }],
  "views": [{ "id": "front", "text": "Front", "yaw": 25, "tilt": 15 }, { "id": "above", "text": "Above", "yaw": 0, "tilt": 85 }] }
```

- Lengths are in any unit, as the model is fitted to its box. `x` runs to the right, `y` up and `z` towards the reader.
- `parts` are what learners can name and point at. A part turns about its own line when it has `turns`, and slides when
  it has `slides`, how far along `x`, `y` and `z`.
- Shapes are `box`, `ball`, `rod` (a cone with `tip`), `ring` and `plate`, a flat outline with a thickness.
- `views` are places to look from. The model opens at the first, and a cue goes to another:
  `{ "object": "hinge", "track": "view", "at": { "said": "from above" }, "to": "above" }`.
- Cues and controls move a part by its `part` id: `rotate` in degrees, clockwise as seen from the end the axis
  points to (from the right, from above or from the reader), `value` from 0 to 1 to slide it, and `opacity` to
  look inside.

Learners turn a model by pulling it or with the arrow keys, which pauses the lesson, and choose a part by its name.
**Reset** goes back to the lesson's own view. The sample course's lesson *How a turning coil makes electricity* opens with a model.

#### Animate part of an illustration

Place an `illustration` in a figure region. Give each moving shape, group or text element a local ID.
For example, a meter can have a fixed face and a moving needle.

```json
{ "id": "meter", "region": "diagram", "kind": "illustration",
  "box": { "x": 0, "y": 0, "width": 100, "height": 100 },
  "alt": "Meter needle moving from the left to the right end of the dial",
  "svg": "<svg viewBox='0 0 160 90'><rect width='160' height='90' fill='#263238'/><path d='M30 25 Q80 -5 130 25' stroke='white' fill='none'/><g id='needle'><path d='M80 75 L30 25' stroke='orange' stroke-width='3'/></g></svg>" }
```

This step turns the needle around its lower right corner. The pivot and translations use the part's own bounds.
A binding accepts the same `part` field. Leave it out to move the whole meter.

```json
{ "id": "measure", "say": "Watch the needle move across the dial.", "ops": [{ "op": "add", "id": "meter" }],
  "cues": [{ "object": "meter", "part": "needle", "track": "rotate", "pivot": [100, 100],
             "from": 0, "to": 90, "at": 0.15, "until": 0.9 }] }
```

A step can also point at a part: `{ "op": "emphasize", "id": "meter", "mark": "highlight", "part": "needle" }` puts a
glow under the needle, and `circle` or `underline` outlines it. The mark moves with the part.

Use a positive `viewBox`, SVG shapes, groups, text (with `tspan` and `textPath`) and `use`, and in `defs` the
definitions they refer to: gradients, patterns, clip paths, masks, filters (blur, drop shadow, offset, colour matrix,
blend, composite, merge, morphology, turbulence and displacement), markers such as arrowheads, and symbols to reuse.
Every reference is local, `url(#id)` or `href="#id"`, and names a definition of the right kind. Trace a `path`, `line`
or `polyline`. Give the illustration meaningful `alt` text. Scripts, style sheets and `style` attributes, links,
embedded or external files, `feImage` and SVG animations are excluded. The [drawing vocabulary](packages/shared/src/illustration.ts) limits each drawing
to 48,000 characters, 800 elements and 24 levels. The whole page must still fit one lesson save.

#### Point at parts of a photo or slide

An image on a lesson page can list named `parts`: regions of what it shows, such as a terminal on a photographed device
or a formula on a slide. Each part has an `id`, a `text` that names it for screen readers and the tutor, a `shape`
(`rectangle` or `ellipse`) and a `box` in percent of the **image itself**, not of the object's box, so it stays on its
feature at every size, including when the image is letterboxed in its box.

```json
{ "id": "photo", "region": "diagram", "kind": "image", "media": "<image id>",
  "box": { "x": 0, "y": 0, "width": 100, "height": 100 }, "alt": "A contactor seen from the front",
  "parts": [{ "id": "aux", "text": "Auxiliary contact", "shape": "rectangle",
              "box": { "x": 62, "y": 20, "width": 18, "height": 30 } }] }
```

A part is hidden until a step marks it, as it marks a formula's part, or a cue or control presents it:

```json
{ "op": "emphasize", "id": "photo", "mark": "highlight", "part": "aux" }
```

A cue or binding names the part with `part` and moves, scales or fades it (`x`, `y`, `rotate`, `scale`, `opacity`), so
the same scenario can show a contact on the schematic and on the photograph.

#### Bring in slides, pictures and figures

**Add pages from a file** under **Lesson file** adds lesson pages from what you already have. The new pages follow the
lesson's pages, or start a lesson when there is none, and each shows its figure in one silent step: download the lesson
file to add narration, mark parts or put questions beside it, then import it again.

- **A PDF slide deck** adds a page for each slide. Export a presentation as a PDF first. The browser draws each slide,
  stores it as a lesson image, and takes the slide's text as its alt text; a scanned slide without text is named by the
  file name and its number.
- **An SVG figure**, such as a diagram exported from Inkscape, Illustrator, Figma or draw.io, stays a drawing: it is sharp
  at any size, and each element with an id is a part that steps can mark, move or trace by name, as in an illustration written
  in the lesson file. The browser writes its styles as attributes and leaves out editors' data, and the figure's
  `<title>` becomes its alt text. A drawing that needs an embedded picture, a file from elsewhere or styles the
  browser cannot write as attributes, or that is too large, is added as a picture instead, and the editor says so.
- **A picture** (a photo or a scan) is stored as a lesson image; name its parts in the lesson file as above.
- **A Lottie animation** (Bodymovin JSON, as After Effects, Figma plugins and LottieFiles export it) is stored as a
  lesson file and shown by an `animation` object. Its images must be embedded, and its fonts must name no file.

#### Play an animation

An `animation` shows a stored Lottie file in a figure region, described by `alt` (or `decorative: true`) as an image is:

```json
{ "id": "spin", "region": "diagram", "kind": "animation", "media": "<file id>",
  "box": { "x": 0, "y": 0, "width": 100, "height": 100 }, "alt": "The rotor turning as the contactor closes" }
```

Its `value` is its playhead, from 0 (its first frame) to 1 (its last). A step's cue plays it with the narration, and a
slider bound to it lets the learner scrub it; a scenario state can hold it at a frame:

```json
{ "id": "close", "say": "Now the contactor closes.", "ops": [{ "op": "add", "id": "spin" }],
  "cues": [{ "object": "spin", "track": "value", "from": 0, "to": 1, "at": 0, "until": 1 }] }
```

Without a cue or binding it plays at its own speed once, or again and again with `"loop": true`. Where the learner's
device reduces motion it rests on its last frame (a loop, its first). It also takes the transform tracks, so a cue can
fade or move it. The player is lottie-web's light build, which never runs an animation's expressions.

#### Preview and save

The lecture editor plays the draft lesson as learners see it. There you can:

- **Import lesson file** to replace the draft lesson with a JSON lesson file, or **Download lesson file** to edit the
  current one. An invalid file is not saved; the editor lists each problem with its path.
- read the **Layout warnings**, which name regions or objects that overlap;
- **Upload image or animation** under **Lesson files** and **Copy file id** to use it as the `media` of an image or animation object;
- **Prepare narration** to voice the steps with the site's speech provider, in the lesson's language and the configured
  voice, and listen before publishing. It voices a long lesson in rounds, and the **Narration** card shows how many
  spoken steps are ready. **Publish** first prepares any narration still missing, then publishes; a lecture is published
  only with every step voiced. If the speech provider fails, the lecture stays unpublished; try again. Changing
  a step's narration, or the site's voice or its pace, means preparing again before the next publication. On a site without speech,
  lectures publish without narration.

A connected agent can also write the lesson. Everything it writes is a draft for you to review.

Under **Details**, set the lecture's title, objectives, cited sections and checkpoint.

- **Learning objectives:** the lesson's start card shows them under the lecture's title, in Markdown. Put links to outside
  resources in the lesson's text.
- **Linked material sections:** lectures cite and ask only the collection's own materials and practice sets. A lecture keeps the
  practice set release it was written with.
- **Tutor guide:** write the learning's tutor guide in the editor. Staff with **Test draft tutor guides** can try it on a
  sample question: the tutor answers as it answers learners in this learning, with the draft guide.

### Publish

Publish the learning, each module and each lecture to show them to the collection's audience.

- Withdrawing a module hides its lectures.
- A published learning or lecture can't be deleted, nor can a module that is published or holds a published lecture.
  Withdraw them first.
- Learners keep their conversations about a deleted lecture; they move to the learning's overview.

Grant **Open learnings and study lectures** to show **Learning** to a learner or group.

### Study a lecture

A learner opens a lecture and chooses **Start the lesson**. The learner sets the pace:

- **Next step** and **Previous step**, or the → and ← keys, move one step at a time. **Play** goes on by itself,
  **Replay this step** says the current step again, and the learner can change the speed and turn captions on or off.
  The timeline slider moves to any step up to the next unanswered question. Beside it, on wider screens, is the step on the
  current page, such as "4/6"; a screen reader hears "Page 2 of 3 · Step 4 of 6".
- Each step plays its narration from clips voiced once, before the lecture was published. When the site has no speech
  provider, narration shows as captions.
- At a step that asks a question, the lesson waits until the learner answers it on the board correctly. TestReady grades
  each answer and records it, wrong ones included; the question shows whether it is right with the author's feedback for
  the answer, the explanation once it is right, and **Show a hint** gives the author's hint. Once the lesson moves past
  it, the question shows only the learner's right answer. A preview in the lecture editor checks answers against the
  draft and records nothing.
- Pages stay on the board side by side in a row, and each page fits the screen above the captions and the player. On
  phones a page reflows into one column. A part of a page whose words outgrow it, such as a question's feedback,
  scrolls within the page, and what a step or an answer adds comes into view.
- A lecture opens where you left it: your place in the lesson is saved as you go, and the questions you answered come
  from your recorded answers. If the lesson has changed since, it starts again from the beginning.
- Reaching the last step, with every question on the way answered, marks the lecture complete; that is the only way to
  complete it.

Learners work on the lesson's board with the same tools as on their own boards: pen and highlighter, notes, text,
shapes, arrows and images, drawn over and around the lesson's pages. They are the same kinds of object as the
lesson's, in the same colours. Their first change makes it their board for the
lecture, saved for them alone like their own boards, included in their data download and deleted with their account. It
needs only access to the lecture, not **Create boards and add private materials**, and does not count among their boards.

**Take the checkpoint** starts a checkpoint attempt that asks the lecture's checkpoint questions and returns to the
lecture.

The learning's page shows **Lecture progress** and recent checkpoint results. **Records** in its sidebar lists up to
100 of the learner's open mistakes and their 100 most recent checkpoint attempts. A mistake is a question the learner last answered wrongly, in a
lesson or a checkpoint, or in practice on a checkpoint's question; it stays open until they answer that question right
anywhere. Each shows where it came from, the learner's answer and, with **See answers and explanations**, the correct
answer. **Practise my mistakes** asks them (up to 100) in one practice session, lessons' questions and checkpoint questions
together. A right answer closes a mistake. **Make a Mistake board** lays out all open mistakes on a new board in the
same learning if they fit in one request. Each mistake gets a row of notes with its question, source and your answer.
If there are too many to fit, TestReady shows a message in your interface language and leaves the board uncreated.
A Mistake board is your own. Mistakes closed later stay on it until you change it, and **Retry my mistakes** practises
the mistakes still open.

On a board, the **Materials** menu opens any material of the learning, cited sections and your own materials, in a
document viewer on the board at that section. Notes added while a viewer is selected are anchored to the page on
screen, **Add an excerpt to the board** puts the words you selected in the section, or else its whole text, beside the
viewer citing it, in as many text items as it takes (select one and open the cited source to read it again), and **Ask about this page** asks the tutor about that page in the open conversation.
Objects of a lesson can cite sections too: select one and open its cited source beside the board.

### The Learning tutor

**Ask the Learning tutor** enables cited questions on lectures and boards, and the tutor's drawings and taught pages on
the learner's boards, their board on a lecture among them.

- Ask in the box at the bottom of your board. In a lecture, it sits next to the playback controls or just below them
  on a small screen. Asking pauses the lesson. The board shows your questions in order, with each answer,
  drawing, playable page and source. Pan to read earlier turns or choose **Jump to latest**. On phones, scroll through the conversation.
  Choose **Load earlier messages** at the top to read older turns in a long conversation.
- Choose **Continue** to resume the lecture from the paused step, even while the tutor is answering. At a question
  stop or the start or end of a lesson, **Back to lecture** returns to the page and leaves playback paused.
- Open **Tutor history** to review a reply, switch conversations or start a new one. Closing history keeps your draft.
  Each lecture and board has its own conversations. Ask about the whole learning on its overview.
  A conversation is titled by its first question and holds up to 50 questions.
- Every question about a lecture or a board tells the tutor what is on the board as you see it: the lesson's objects
  where they are drawn, your items, and what you selected. Select objects of the lesson or your items and choose **Ask
  about selection** to ask about them in the conversation that is open.
- The tutor helps you answer a lesson's questions yourself: until you answer one correctly it does not know its answer,
  nor the lesson past it, and once you have it can discuss it fully.
- A source the tutor cites opens beside the conversation, with a link to the whole material where there is one.
- For a correction, the tutor can mark the work beside your selection. For a worked example, it can build a page in
  steps. Choose **New teaching page** in the question box to request a fresh page for this question. The page appears
  with the answer. Choose **Open board** to see it in context and **Back to previous view** to return.
- Play a page and choose **Ask about this step** to ask about the part you are watching. You can do this before
  deciding whether to keep the page. Playing a tutor page leaves lecture progress unchanged.
- **Keep** gives you an editable copy on your board. The conversation keeps the original explanation for replay.
  **Undo all** discards a pending drawing and leaves the rest of the conversation in place.
- You can move or erase kept items. Items that rely on a source you can no longer open stay hidden until you have
  access again.
- Ask the tutor to check your working, quiz you, hear you teach a concept back, work through your mistakes, find the rule
  in the reference, give the key concepts or show a worked solution: it loads the matching skill when staff have turned one on (see
  [Tutor skills](#tutor-skills)). Every tutor can read
  your open mistakes, in lessons and practice sets, most recent first; it sees a practice set question's correct answer
  only with **See answers and explanations**, and never a lesson question's, which is yours to answer.
- Every tutor (Search, Practice and Learning) accepts spoken questions of up to 30 seconds when the site configures
  transcription, and **Read aloud** uses the configured voice.
- Saved tutor output follows the current access to its sources.

What each tutor reads:

| Tutor | Sources |
| --- | --- |
| **Search** | All published materials the learner can access |
| **Learning**, in a lecture | The lecture's lesson and the sections it cites, plus the learner's own materials in that learning |
| **Learning**, about the learning or a board | The sections the learning cites, plus the learner's own materials in that learning |
| **Practice tutor**, on a lecture checkpoint | That lecture's sections and its learning's guide |
| **Practice tutor**, on other questions | The published materials linked to the bank |

Withdrawing a material removes it from the reader, tutor retrieval and the citations that name it.

## Practice and exams

- **Exams** lists the published mock exams of the collections a learner can open, with their time limit, pass mark and
  the learner's latest result, a page at a time (**Show more** reads the next). It needs practice access; starting an exam also needs the grant to submit answers.
- **Practice** lists the sets the learner can access, a page at a time. A learner practises a set:
  - in order;
  - as a **Shuffled** draw of 10, 25, 50 or 100 questions, or all of them;
  - as **My mistakes**: the set's questions they last answered wrongly, anywhere, each closed by a right answer.

  They can end a session at any point after answering a question. **Read aloud** speaks a question and its options when
  the site configures speech and the learner has **Listen to tutor replies read aloud**.
- Checking an answer says whether it is right. With **See answers and explanations**, the learner also sees the correct
  answer, the feedback for the options they chose, the explanation and the tutor's feedback on a written answer, in
  practice, in an exam's results and in a learning's **Records** (a Mistake board shows only their answers), and can ask the Practice tutor about a
  practice set's question. Without it,
  an answer is only right or wrong.
- Signed-in learners can open their own practice records under **Practice records** and download them with **Download
  my data**.

### Generate and Search

- **Generate** accepts pasted text and documents parsed in the browser. If the source is too long for one request,
  edit it down to the passage you want to use before generating. Staff with collection access can save the
  generated questions as a draft and review them in the practice set editor.
- **Search** finds questions in published sets by their text.
- The tutor composer accepts an image, attached or pasted, when the assigned model supports image input; a large image is
  scaled down in the browser.
- Learner results respect group membership, and show answer keys only with **See answers and explanations**. Staff
  with content management permission can review the keys for the material they manage.

## Your own boards and learnings

Inside any learning you can open, choose **New board** to work on a board of your own, and add files (documents, and
recordings when the site transcribes them) or pasted text under **Materials**. A file is kept with your material, which
only you can open. Grant **Create boards and add private materials** to enable this.

- File import reads the text in the browser as a collection's import does (see [Add study
  materials](#add-study-materials)), and keeps the file as the material's original, which only you can open.
- Images you upload to a board, and images the tutor creates there, are stored with the board.
- A tutor conversation in a learning is about the whole learning, one lecture or one of your boards. It is kept until
  you delete it.

Grant **Create and edit own learnings** to let a learner build learnings of their own from any collection they can read,
in the same learning editor, which **Edit** beside the learning's title opens. An own learning is private and live as it
is saved; staff can't see it.

How much an account keeps is bounded by its quotas, which the site owner sets (see [Limits and quotas](#limits-and-quotas)):
its own learnings, its boards in each learning (a lecture's board does not count), the files it stores (its own materials'
originals, the images on its boards and in the lectures of its own learnings) and the text it adds (its own materials'
sections, its boards' items and the lesson pages of its own learnings). When an account reaches a quota, TestReady says
how much it uses of how much it may. Each account also keeps up to 500 tutor conversations across Search, Practice and
Learning, each of up to 50 questions.

**Download my data** under **Settings → Privacy & data** downloads everything your account keeps in one JSON file: your
learnings with their lessons, your boards (your own and those on lectures, with the tutor notes and drawings you kept),
materials and progress, your practice and exam attempts with your answers, and your tutor conversations of every kind
(Search, Practice and Learning) with your questions and saved follow-up messages, and the feedback you sent on lectures.
The download works after feature
access ends and includes each tutor reply while you can still open it in the conversation.

## AI settings

The deployment decides which provider endpoints staff may use and holds the key that encrypts saved provider keys; see
[Configure AI](DEPLOYMENT.md#configure-ai). Everything else is set in TestReady. AI stays unavailable until a model
profile is saved as the site default or assigned to the learner's group.

Sign in as an owner, or as a manager with **View AI configuration** and **Edit AI provider settings and rotate the API
key**. Expand **AI → Models** in the manager sidebar. Each panel has its own link. When the sidebar shows only
icons, select the Models icon to open the same menu.

Start in **Model profiles**. On a new site, select **Add a new API key**. Once you save the key, the same page
offers **Create a model profile**. The list marks the site default and profiles assigned to groups.

### System prompt

The **System prompt** is the site's own instructions for every AI request it makes: tutor replies of every kind,
question generation and written-answer grading. Write there what every answer must follow, such as the audience, tone,
language rules or your institution's policies; TestReady sends no such rules of its own. The system prompt comes first in
each request, ahead of the task's instructions, and the teaching guides and tutor skills apply within it. A new site has
none, and an empty system prompt sends nothing. It holds up to 4,000 characters.

Before saving, expand **Try it on the tutor** under the text. The tutor answers a sample question as it answers learners,
with the draft in place of the saved system prompt, on your own model and daily allowance; nothing is saved. **Save system
prompt** applies it to the next request; the change is recorded in **Audit history**. Reading it needs **View AI
configuration**, and changing or trying it **Edit AI provider settings and rotate the API key**.

### API keys

Under **API keys**, select **Add a new API key**, choose a provider and enter a name and the key. TestReady supplies
the provider's API root. For OpenAI-compatible models and pi-image, choose or enter a deployment-approved base URL.
TestReady encrypts the key and never shows it again. Several profiles and media capabilities can share a key.

- **Replace key** stores a new key under the same name. TestReady checks each linked model profile, speech service
  and transcription service. If any check fails, the current key stays active.
- **Delete key** removes a key that nothing uses. A key that a model profile or a media capability uses cannot be
  deleted: give them another key first.

### Model profiles

1. Select **Create a model profile** and choose the provider, the API key (which decides the endpoint) and the model.
   - **Fetch models** lists the models available to the key and supported by the provider's pi catalogue.
     OpenAI-compatible profiles take the endpoint's own model IDs and use text input.
   - Advanced settings include reasoning effort, token budget, temperature, Top P, a timeout and retries.
2. **Save profile** verifies that the selected model can return a result through a tool call.
3. When there is no usable default or saved profile, the first profile suggests **Use as the site default**. Clear that
   option to save a profile for group assignment only.

**Delete profile** removes a profile that is neither the site default nor assigned to a group; its API key stays.

### Speech, transcription and images

Voice and images are optional. Learners can always type and read. Open **Media** and expand the service you want
to configure. Choose a provider, an API key and a model. Speech and transcription support Fish Audio, OpenAI and
Google. Images use a pi-image gateway. Leave the voice empty for the provider's default. Saving speech synthesizes a short phrase.
Saving transcription sends a synthetic voice clip. A failed test leaves the previous setting in place.
**Turn off** removes a capability. The deployment must approve each key's endpoint, as for model profiles. Learners also need the **Listen to
tutor replies read aloud** (`speech.use`) or **Let the tutor create images** (`images.generate`) grant. Voice questions
use the existing tutor grants.

### Daily tutor allowances

Every request on a learner's model (tutor questions, generation, short-answer grading) counts the tokens it sends and
receives toward the learner's daily allowance, which resets at midnight UTC. An allowance of 0 means no tutor. Each learner
has one allowance:

1. their own, set under **Users** on the account by an AI configuration editor who can read the accounts;
2. otherwise the allowance of their group assignment (below), the same assignment that gives them their model;
3. otherwise the default under **AI → Models → Daily tutor allowance**, for learners without a group or personal allowance.

### Group assignments

Open **Group assignments** from the manager navigation, or select **Assign to a group** on a saved profile. The page
lists each visible learner group with its profile, priority and daily allowance, and the profile list shows whether a
profile is assigned to a group.

- Select a learner group, choose a saved model profile, a priority and a daily allowance, or choose **Uses site default**
  to clear the assignment.
- Generation, explanations and short-answer grading use the assigned profile. If several of a learner's groups are
  assigned, the lowest priority number decides both the model and the allowance; between equal numbers, the group
  created first decides. Learners without a matching assignment use the site default.
- Viewing the page needs AI configuration read access and learner group read access. Assigning a profile needs AI
  configuration edit access and edit access to that group.
- The groups and accounts still need the learning-tool permissions for each operation.

### Tutor skills

A new site has no tutor skills. Example skills are in the repository's `tutor-skills/` folder, one folder per skill, and
the local preview imports them all. Open **Tutor skills** and select **New skill**, then **Import SKILL.md**, to add one,
or edit a skill and import a file to update it; **Export SKILL.md** downloads one. Up to 12 skills can be offered to the
tutor at a time. The file has YAML front matter with `name` and `description`, and a Markdown body with the
teaching instructions. See the [skill list and update guide](tutor-skills/README.md) for examples and renamed skills.

Try a draft on one sample question using your own model and allowance. It replaces a skill of the same name for the trial.
Check follow-ups, boards, materials, catalog questions and mistakes separately as a learner.

For graphs and diagrams, import and enable [visual-explanation](tutor-skills/visual-explanation/SKILL.md).
Try asking “How does doubling x change x²?” on a lecture or personal board. The tutor can plot a curve and
mark points directly on the board without an image provider. Choose **New teaching page** to ask for a sequence.
The model decides which skills to load and what to draw.

## Tutor records and privacy

Tutor replies stream to the browser and are recorded after the Worker rechecks access. Learners can send another message
while a reply is in progress; the tutor reads it after the current tool round, and **Stop** ends the run.

- **Traces:** every tutor run keeps a trace with the model, timing, token usage, tool outcomes and source references.
- **Retention:** only the site owner sets how many days to keep run records (30 by default, up to 365), under **Data &
  privacy → Tutor run records**. The change is audited, and the daily cleanup applies it to existing records. It
  governs run records only (traces and saved run content), never learners' conversations.
- **Conversations:** Search, Practice and Learning keep one kind of conversation: each question and reply is a turn.
  Practice and Learning conversations are kept until the learner deletes them or their account is deleted. A Search
  conversation ends 30 minutes after it starts or when the learner signs out.
- **Saved conversations:** saving tutor conversations is on by default. Each run then also stores its content (prompt,
  context, tool calls and results, and the reply) in the `content` column of `tutor_runs`, for the owner's retention
  period, and its turn keeps the messages the learner sent during the run. Learners can turn off **Save my tutor
  conversations to help improve the tutor** under **Settings → Privacy & data** at any time; this deletes that saved content and those messages
  and stops saving them; the conversations' questions and replies stay until the learner deletes them. The privacy
  policy says the same.
- **Reports:** in Practice and Learning conversations, **Report this answer** shares that exchange with the owner. Open
  **Data & privacy → Tutor reports** to inspect the excerpt with the practice question or the learning, lecture or board
  it was about, and its trace while the run is kept, or download the report for review. Opening a report is audited.

Treat saved conversations and downloaded reports as learner data: remove identifying details before building evaluation
sets or cases.

## Connect an agent

Agents such as Claude or Codex can work with TestReady through its MCP server. Copy the address from **Settings →
Connected agents** (`https://<your-site>/api/v1/mcp`, or `http://localhost:8790/api/v1/mcp` in the local preview) and
add it as a remote MCP server in the agent. The agent opens TestReady's **Connect an agent** page, where you sign in,
check the agent's name and where its access goes, and choose its access:

- **Read:** the learnings, collections, materials and question banks available to your account.
- **Read and draft:** also create learnings, write drafts of their syllabus and lectures, write each lecture's lesson
  (`lesson_guide` says how to write a good one, `check_lesson` lists what to improve, and `view_page` shows the agent
  a page as learners see it, where the site has a browser for it), upload or generate lesson images, prepare narration, and bring sources as materials: the text of a collection's material draft (with content
  rights on the collection) or of your own material in a learning. Agents send text and images up to 1 MB; you
  attach original files and larger images in the editor.

The agent can do only what your account can do, and it never publishes or deletes: a person reviews its drafts in the
learning editor and publishes them. A learning you own is live as the agent saves it. **Settings → Connected agents**
lists your agents, and **Disconnect** ends an agent's access at once. See
[how agents connect](design/saas.md#agents-through-mcp).

## Languages

Every supported language translates the whole interface. The owner chooses the languages offered to visitors and the
default under **Site → Languages** in the manager workspace; until then all are offered.

- Visitors change the interface language from the header's language menu, and signed-in accounts from their account menu; accounts choose the theme and accent under **Settings → Appearance**. A visitor whose saved language is turned off
  sees the default, and visitors without a saved choice get their browser language when it is offered.
- The setting is stored in D1, audited, and delivered with the session, so it applies before sign-in.
- Study content isn't translated. The same page sets the site's single **content language**, the language every exam,
  lecture, practice set and study material is written in. Content keeps its `lang` and direction in every interface
  language. Question generation, short-answer grading, material search, reading a question aloud and transcribing a
  material use the content language, while tutor replies, reading them aloud and spoken questions follow the visitor's
  interface language.

## Limits and quotas

The site owner keeps storage and costs in hand under **Site → Limits** in the manager workspace. Only the owner sees
these settings; each change is recorded in **Audit history**.

- **Largest upload** bounds every file anyone uploads: a material's original and an image for a board, a lecture or a
  question (24 MB on a new site). A larger image is scaled down in the browser before it is stored. The limit reaches
  the browser with the session, so a larger file is refused before it is sent.
- **Board the tutor reads** and **Words of each item** bound how much of a board the tutor reads with each question: the
  selected items first, then those nearest what the learner looks at, up to a budget of tokens (8,000 on a new site), each
  item with up to that many characters of its words (600 on a new site).
- **Default quotas** apply to every account without quotas of its own or from a learner group.

Each account has these quotas:

| Quota | Counts | New site |
| --- | --- | --- |
| **File storage** | The originals of its own materials, and the images on its boards and in the lectures of its own learnings | 256 MB |
| **Text storage** | The text of its own materials, the items on its boards and the lesson pages of its own learnings | 4 MB |
| **Own learnings** | Learnings the account creates for itself | 20 |
| **Boards per learning** | Its own boards in each learning; a lecture's board does not count | 50 |
| **Longest written answer** | The longest written answer its model grades, in characters | 2,000 |

An account's quotas are its own, set by the owner on the account under **People → Users**, where the owner also sees
the storage it uses; otherwise those of its learner group, set under **People → Learner groups**; otherwise the site's
default quotas. A group's quotas have their own priority: when several of an account's groups have quotas, the lowest
priority number decides, and between equal numbers the group created first. A storage, learning or board quota of 0
keeps an account from adding any.
