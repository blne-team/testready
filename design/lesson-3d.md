# 3D models in a lesson

**Status, 25 December 2026: steps 1 to 3 of the [order of work](#order-of-work) are built, except the link in step 3 for agents with a browser of their own. Steps 4 and 5 are plans.** How a lesson shows something the learner can turn around and look inside. It adds one kind of object to the board of [Teaching components](board-components.md).

**The board stays as it is.** Text, formulas, drawings and the learner's own layer keep their renderers. A 3D model is one object in a figure region, beside them. [Why](#why-not-the-whole-board) is at the end.

## Decisions

1. **A model is data, not a file and not code.** An author or an agent describes parts made of simple shapes. The lesson stores them as it stores a plot. Files from a 3D program come later, behind the same parts.
2. **It is drawn on a plain 2D canvas, everywhere, and never with WebGL.** A canvas keeps up on a phone ([measured](#what-we-measured)), so one way to draw serves the lesson, the storyboard, the agents' pictures and print.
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
    { "id": "coil", "text": "Coil", "turns": { "axis": "z", "about": [0, 0, 0] }, "shapes": [
      { "shape": "rod", "radius": 0.075, "from": [0, 1.05, -1.35], "to": [0, 1.05, 1.35], "color": "copper" } ] }
  ],
  "views": [ { "id": "side", "text": "Side", "yaw": 41, "tilt": 22 }, { "id": "end", "text": "End", "yaw": 0, "tilt": 0 } ]
}
```

| Field | Means |
| --- | --- |
| `parts` | What can be named, pointed at and moved. `text` is the name learners see, in the lesson's language |
| `shapes` | `box`, `ball`, `rod` (a cone with `tip`), `ring`, and `plate`: a flat outline with a thickness. Colours and materials are names from one list, chosen to read on the board |
| `turns`, `slides` | The one axis a part turns about, through a point, and how far it slides along a line |
| `views` | Named places to look from. The first is where the model opens |

## How it moves and is pointed at

Cues, controls and scenarios reach a part as they do in an illustration ([lesson-motion.ts](../packages/shared/src/lesson-motion.ts)).

| To | Uses | New |
| --- | --- | --- |
| Turn a part | `rotate`, in degrees about the part's own axis | Only its meaning for a part of a model |
| Slide a part | `value`, from 0 where it stands to 1 at the end of its line | The same |
| Look inside | `opacity` of a part | Nothing |
| Point at a part | `emphasize` with `part` | How a model shows it: the rest is seen through, behind it, until the step ends |
| Look from somewhere | A cue to one of the `views` | One track, `view` |

- **The viewpoint is the learner's.** Turning the model pauses the lesson, as using any control does. Reset, or the next step that names a view, takes them back.
- **Dragging turns the model, never a part.** Moving a part by hand on a flat screen is a guess about depth. A part is moved from a control or from the flat drawing beside it.
- **A part is chosen from a list of names as well as on the model,** by keyboard and touch. On a phone, dragging sideways turns the model and dragging up scrolls the page.

## How it is drawn

[modelScene.ts](../frontend/src/features/learning/objects/modelScene.ts) builds the scene once from the data. Three.js makes the shapes, places them, and finds the part under a finger. [modelRaster.ts](../frontend/src/features/learning/objects/modelRaster.ts) fills their triangles, and keeps for every pixel how near what it shows is. Shapes that touch or pass through each other are therefore exact, such as an axle through a ring.

- **We first sorted whole faces from far to near and filled them in that order.** It is less code, but a lid on a box already came out with a jagged edge.
- **No maintained library draws this way.** Three.js once had such a renderer and removed it. Ours is one function of about fifty lines.
- **A model keeps its size as it is turned round,** and leaves room for everything its parts do in the lesson.
- **Parts seen through are drawn whole and laid down as one picture,** so nothing shows of how they are put together.

**The Worker never runs any of this.** It stores a model as text and sends it with the page, and the reader's own browser draws it. An agent that writes over MCP looks at its page too:

- **In the picture Cloudflare's browser takes** (built). That browser [no longer draws WebGL](https://developers.cloudflare.com/changelog/post/2026-12-14-lab-webgl/) outside experimental sessions, which a plain canvas does not need.
- **In its own browser, when it has one** (planned). `view_page` would answer a link beside the picture. It opens that one page of the draft, live, in the agent's session, and stops working after a few minutes, as the sealed ticket behind today's pictures does. The agent would see movement and could use the controls.

### What we measured

**On an iPhone** (iOS 18.7, 390 × 844 at three pixels to one), with the [generator](#what-an-author-writes) turning and whole faces sorted, before we kept depths:

| Drawn with | Pictures a second | Time for each | Longest wait |
| --- | --- | --- | --- |
| Vector shapes (SVG) | 60 | 7.0 ms | 18 ms |
| A 2D canvas | 60 | 3.7 ms | 18 ms |
| WebGL | 60 | 0.6 ms | 18 ms |

WebGL is faster, but nobody would see it at this size. It would also bring a second way to draw, a limit on how many models a page shows, and no picture on devices or services without it.

**As it is drawn now,** the same iPhone keeps 60 pictures a second, with no wait longer than 17 ms, on a picture of 1,074 × 1,074 pixels. The generator takes 2.8 ms, and 120 balls, the most shapes a model takes, 9.4 ms.

In Chrome on the development machine, where a picture has to be done in 16 ms to keep 60 a second:

| Size on the page | Generator | 120 balls |
| --- | --- | --- |
| A phone, 360 × 300 at three pixels to one | 3.3 ms | 7.2 ms |
| A laptop, 480 × 390 at one to one | 2.5 ms | 6.0 ms |
| A large screen, 900 × 700 at two to one | 9.3 ms | 15.7 ms |

The time grows mostly with the size of the picture. The code that draws a model is a file of its own, 186 KB (53 KB compressed), fetched only with a model. Not measured: an older Android phone, battery use, and long sessions.

## Where it is in the code

| Place | Holds |
| --- | --- |
| [board-model.ts](../packages/shared/src/board-model.ts) | The fields, shapes, colours and limits, and which motion each part takes |
| [board-object.ts](../packages/shared/src/board-object.ts) | The kind: a figure, on lesson pages. Its words are its `alt` and the names of its parts, which is what the tutor and screen readers get |
| [lesson-motion.ts](../packages/shared/src/lesson-motion.ts), [lesson-scene.ts](../packages/shared/src/lesson-scene.ts) | The `view` track, and where a model is looked at from at each moment |
| [BoardModel.vue](../frontend/src/features/learning/objects/BoardModel.vue), [modelScene.ts](../frontend/src/features/learning/objects/modelScene.ts), [modelRaster.ts](../frontend/src/features/learning/objects/modelRaster.ts) | Turning it by hand or by keyboard, the names of its parts and its views; its scene; and filling the picture |
| [lesson-guide.ts](../workers/src/mcp/lesson-guide.ts) | When 3D helps and when a drawing is better, with one worked example |

Nothing changes in access, storage, quotas, export or publication: a model is part of its page.

**One library in the browser:** `three` (MIT), pinned. None in the Worker.

## What the first author missed

An agent with nothing but the guide wrote a chemistry lesson, "Why methane is a tetrahedron, and not a flat cross", whose bonds fold by a slider. The guide and the pictures were corrected where they misled it. Four things it wanted do not exist yet, and wait until more authors ask:

- **A label on a part,** such as 109.5° at the angle itself, that stays with it as the model is turned.
- **Turning about any line,** not only along x, y or z. Until then the whole model has to be placed so that its lines fit.
- **A shape that follows two parts,** such as the edge between two atoms that move.
- **Taking hold of a part.** [We decided against it](#how-it-moves-and-is-pointed-at) for now, as a pull on a flat screen says nothing about depth.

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
| **3. Models** (built, but for the link; an agent [wrote a second lesson](#what-the-first-author-missed)) | Models for lesson authors and their agents, and the link for agents with a browser of their own | The whole prototype is an ordinary lesson. An agent writes a second one, in another subject, from the guide alone |
| **4. The tutor** | `model` on pages the tutor teaches | The tutor answers "what is behind the magnet?" with a view of it |
| **5. Files** | Models from a 3D program, by the [rules already written](lesson-equipment-assets.md#if-rotation-earns-its-place) | A teacher names a lesson simple shapes cannot show |

Simple shapes suit machines, circuits, geometry, crystals and molecules. **They do not suit a heart or a leaf.** If such subjects come first, step 5 moves forward.

## Why not the whole board

- Text in a 3D scene cannot be selected, translated or read aloud, and formulas and controls would be built again.
- A phone lays a page out as a reading column. A scene cannot.
- The tutor reads and draws typed objects. An open scene says nothing to it.
- Drawing web content inside WebGL is new in Chrome and missing elsewhere.
