# 3D models in a lesson

**Status: proposal, 25 December 2026. Steps 1 and 2 of the [order of work](#order-of-work) are built, and are not about 3D. Nothing else here is.** How a lesson shows something the learner can turn around and look inside. It adds one kind of object to the board of [Teaching components](board-components.md), and replaces the order of work in [Showing real equipment](lesson-equipment-assets.md#if-rotation-earns-its-place), whose notes on model files still hold.

**The board stays as it is.** Text, formulas, drawings and the learner's own layer keep their renderers. A 3D model is one object in a figure region, beside them. [Why](#why-not-the-whole-board) is at the end.

## Decisions

1. **A model is data, not a file and not code.** An author or an agent describes parts made of simple shapes. The lesson stores them as it stores a plot. Files from a 3D program come later, behind the same parts.
2. **Vector shapes first, WebGL only if they are too slow.** The scene drawn as vector shapes gives every picture, on any device. Whether it also turns smoothly under a finger on a real phone is the first thing to test. If it does, there is one way to draw and no WebGL at all. If not, WebGL draws the model a learner is turning.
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

## How it is drawn

The table says what WebGL would take over if the test on a phone calls for it. Everything else is drawn as vector shapes either way.

Browsers allow only a few WebGL drawings at a time, and a storyboard shows dozens. Some devices have none.

**The Worker never runs any of this.** It stores a model as text and sends it with the page, and the reader's own browser draws it. An agent that writes over MCP looks at its page too:

- **In its own browser, when it has one.** `view_page` answers a link beside the picture. It opens that one page of the draft, live, in the agent's session, and stops working after a few minutes, as the sealed ticket behind today's pictures does. The agent sees movement and can use the controls, and no browser of ours runs.
- **Else in the picture Cloudflare's browser takes.** That browser no longer draws WebGL outside its [experimental lab sessions](https://developers.cloudflare.com/changelog/post/2026-12-14-lab-webgl/), so the picture shows a model in vector shapes, which needs nothing new.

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

**One new library in the browser:** `three` (MIT), pinned. None in the Worker.

## What it does not solve

The prototype feels alive for three reasons, and only one is 3D. The others help every subject and need no 3D:

- **Computed numbers** (built). A control changes things in proportion. The voltage follows a sine, and depends on the angle and the distance together, so a page works it out from named quantities, and a `readout` shows it.
- **Dragging the thing itself** (built). Pulling a drawing or a plot's point sets the control that moves it.
- **`focus`** (built), so the rest of the page steps back.

## Order of work

| Step | Delivers | Done when |
| --- | --- | --- |
| **1. Quantities and dragging** (built) | Named quantities, `readout`, and pulling a drawing or a plot's point by hand | The generator lesson works in the product without its 3D part: it is in the sample course |
| **2. `focus`** (built) | One thing at a time | The same lesson, on a phone |
| **3. Models** | First the test on a phone, which decides about WebGL. Then this page, for lesson authors and their agents | The whole prototype is an ordinary lesson. An agent writes a second one, in another subject, from the guide alone |
| **4. The tutor** | `model` on pages the tutor teaches | The tutor answers "what is behind the magnet?" with a view of it |
| **5. Files** | Models from a 3D program, by the [rules already written](lesson-equipment-assets.md#if-rotation-earns-its-place) | A teacher names a lesson simple shapes cannot show |

Simple shapes suit machines, circuits, geometry, crystals and molecules. **They do not suit a heart or a leaf.** If such subjects come first, step 5 moves forward.

## Why not the whole board

- Text in a 3D scene cannot be selected, translated or read aloud, and formulas and controls would be built again.
- A phone lays a page out as a reading column. A scene cannot.
- The tutor reads and draws typed objects. An open scene says nothing to it.
- Drawing web content inside WebGL is new in Chrome and missing elsewhere.
