# 3D models in a lesson

**Status: proposal, 25 December 2026. Nothing here is built.** How a lesson shows something the learner can turn around and look inside. It adds one kind of object to the board of [Teaching components](board-components.md), and replaces the order of work in [Showing real equipment](lesson-equipment-assets.md#if-rotation-earns-its-place), whose notes on model files still hold.

**The board stays as it is.** Text, formulas, drawings and the learner's own layer keep their renderers. A 3D model is one object in a figure region, beside them. [Why](#why-not-the-whole-board) is at the end.

## Decisions

1. **A model is data, not a file and not code.** An author or an agent describes parts made of simple shapes. The lesson stores them as it stores a plot. Files from a 3D program come later, behind the same parts.
2. **One scene, drawn two ways.** WebGL draws the model a learner turns. The same scene drawn as vector shapes gives every still picture, and serves devices without WebGL.
3. **Its parts move by the cues and controls we have.** A slider can turn a coil in the model and in the drawing beside it at once.
4. **The library loads with the first model,** as the Lottie player does. A lesson without one costs nothing.

## What an author writes

```json
{
  "id": "generator", "kind": "model", "region": "right", "box": { "x": 0, "y": 0, "width": 100, "height": 100 },
  "alt": "A coil on an axle between two magnets, with two rings, brushes and a lamp",
  "parts": [
    { "id": "magnets", "text": "Magnets", "shapes": [
      { "shape": "box", "size": [1, 2.7, 3], "at": [-2, 0, 0], "color": "red" },
      { "shape": "box", "size": [1, 2.7, 3], "at": [2, 0, 0], "color": "blue" } ] },
    { "id": "coil", "text": "Coil", "turns": { "about": [0, 0, 0], "axis": "z" }, "shapes": [
      { "shape": "rod", "radius": 0.075, "from": [0, 1.05, -1.35], "to": [0, 1.05, 1.35], "color": "copper" } ] }
  ],
  "views": [ { "id": "side", "text": "Side", "yaw": 41, "tilt": 22 }, { "id": "end", "text": "End", "yaw": 0, "tilt": 0 } ]
}
```

| Field | Means |
| --- | --- |
| `parts` | What can be named, pointed at and moved. `text` is the name learners see, in the lesson's language |
| `shapes` | `box`, `ball`, `rod`, `ring`, and a flat outline pulled to a thickness. Colours and materials come from a named palette, so a model fits both themes |
| `turns`, `slides` | The one axis a part turns about, or the line it slides along |
| `views` | Named places to look from. The first is where the model opens |

## How it moves and is pointed at

The address of a part (`object.part`), cues, controls and scenarios already exist in [lesson-motion.ts](../packages/shared/src/lesson-motion.ts).

| To | Uses | New |
| --- | --- | --- |
| Turn a part | `rotate`, in degrees about the part's own axis | Only its meaning for a part of a model |
| Slide a part | `value`, from one end of its line to the other | The same |
| Look inside | `opacity` of a part | Nothing |
| Point at a part | `emphasize` with `part` | How a model shows it: the rest fades |
| Look from somewhere | A cue to one of the `views` | One track, `view` |

- **The viewpoint is the learner's.** Turning the model pauses the lesson, as using any control does. Reset, or the next step that names a view, takes them back.
- **Dragging turns the model, never a part.** Moving a part by hand on a flat screen is a guess about depth. A part is moved from a control or from the flat drawing beside it.
- **A part is chosen from a list of names as well as on the model,** by keyboard and touch. On a phone, dragging sideways turns the model and dragging up scrolls the page.

## Two ways of drawing

This is needed, not only nice to have. **Since 14 December 2026 Cloudflare's browser draws no WebGL** in the sessions we take pictures with, and its replacement is [not for production](https://developers.cloudflare.com/changelog/post/2026-12-14-lab-webgl/). An agent looking at its page with `view_page` would see an empty box. Browsers also allow only a few WebGL drawings at a time, and a storyboard shows dozens.

| Where | Drawn with |
| --- | --- |
| The lesson being studied, and the author's preview | WebGL, one at a time for each model in sight, released when it scrolls away |
| Storyboard, pictures for agents, a lecture's picture on Home, print | Vector shapes |
| A device without WebGL, or one that takes it away | Vector shapes, still turned by the learner |

### What we measured

Three.js 0.187.0, the generator above without its wires, Chrome 159 on this machine, under the site's own [security policy](../frontend/public/_headers), which nothing violated:

| | Result |
| --- | --- |
| Download, compressed | 144 KB for the library, 6 KB more to draw vector shapes. A file loader would add 14 KB |
| One vector picture | 5 to 12 ms, about 1,100 to 1,400 shapes and 250 to 300 KB |
| With WebGL switched off | WebGL fails as expected, and the vector drawing is unchanged |

Not measured: a real phone, battery use, and long sessions. The vector colours came out brighter than WebGL's and need matching. Where shapes pass through each other the vector drawing can order them wrongly, so a check should find parts that do.

## What changes in the code

The Lottie `animation` object shows the way, and a model needs less, since it stores no file.

| Place | Change |
| --- | --- |
| [board-object.ts](../packages/shared/src/board-object.ts) | The kind: a figure, on lesson pages. Its words are its `alt` and the names of its parts, which is what the tutor and screen readers get |
| [board-object-schema.ts](../packages/shared/src/board-object-schema.ts) | Its fields and limits. Parts join `objectParts`, so cues and marks are checked as for an illustration |
| [lesson-motion.ts](../packages/shared/src/lesson-motion.ts) | The `view` track, and which tracks a part takes |
| `frontend/…/objects/BoardModel.vue` and `modelScene.ts` | The view, and the scene built once from the data for both ways of drawing |
| [lesson-checks.ts](../packages/shared/src/lesson-checks.ts) | Parts hidden from every view, too many shapes, parts that pass through each other |
| [lesson-guide.ts](../workers/src/mcp/lesson-guide.ts) | When 3D helps and when a drawing is better, with one worked example |

Nothing changes in access, storage, quotas, export or publication: a model is part of its page.

**One new library in the browser:** `three` (MIT), pinned.

## What it does not solve

The prototype feels alive for three reasons, and only one is 3D. The others help every subject and need no 3D:

- **Computed numbers.** A control changes things in proportion. The voltage follows a sine, and depends on the angle and the distance together. That needs named quantities, computed by the safe expressions plots use. `readout`, planned in [Controlling the presentation](lesson-presentation.md#3-point-at-one-thing-at-a-time), shows one.
- **Dragging the thing itself.** A handle on a part of a drawing, or on a plot's point, that sets a control.
- **`focus`,** so the rest of the page steps back.

## Order of work

| Step | Delivers | Done when |
| --- | --- | --- |
| **1. Quantities and dragging** | Named quantities, `readout`, handles on drawings and plots | The generator lesson works in the product without its 3D part |
| **2. `focus`** | One thing at a time | The same lesson, on a phone |
| **3. Models** | This page, for lesson authors and their agents | The whole prototype is an ordinary lesson. An agent writes a second one, in another subject, from the guide alone |
| **4. The tutor** | `model` on pages the tutor teaches | The tutor answers "what is behind the magnet?" with a view of it |
| **5. Files** | Models from a 3D program, by the [rules already written](lesson-equipment-assets.md#if-rotation-earns-its-place) | A teacher names a lesson simple shapes cannot show |

Simple shapes suit machines, circuits, geometry, crystals and molecules. **They do not suit a heart or a leaf.** If such subjects come first, step 5 moves forward.

## Why not the whole board

- Text in a 3D scene cannot be selected, translated or read aloud, and formulas and controls would be built again.
- A phone lays a page out as a reading column. A scene cannot.
- The tutor reads and draws typed objects. An open scene says nothing to it.
- Drawing web content inside WebGL is new in Chrome and missing elsewhere.
