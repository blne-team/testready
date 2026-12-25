import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Scene, Shape, SphereGeometry, Box3, TorusGeometry,
  Vector2, Vector3,
} from 'three'
import type { ModelAxis, ModelColor, ModelPart, ModelShape, ModelViewpoint } from '@testready/shared'
import { cornerNumbers, fillTriangles, type Raster } from './modelRaster'

/**
 * A model of a lesson page as a scene, drawn on a plain canvas (design/lesson-3d.md): Three.js makes its shapes and says
 * where they are, and we fill their faces (`fillTriangles`). So it takes no graphics hardware, any number of pictures of it
 * can be on a page, and it is the same wherever it is drawn. Only what shows a model loads this module, and the library
 * with it.
 */

/** Each colour as it looks in plain light, on the chalkboard and on paper alike. */
const colors: Record<ModelColor, number> = {
  red: 0xd9503f, blue: 0x3f74d6, green: 0x4f9a5b, yellow: 0xe3b93f, violet: 0x9068cc, white: 0xeeeae2, grey: 0x9a9ca6, dark: 0x5a5d69,
  copper: 0xc9702a, brass: 0xd9a640, steel: 0xaeb3bf, wood: 0xa87b4f,
}
/** What a part does now, in the terms of its lesson: turned by `rotate` degrees, slid by a share of its way, and as clear as `opacity`. */
export interface PartPose { rotate?: number; value?: number; opacity?: number }
/** Where the light comes from, and how much of it falls from there, from above and from everywhere. */
const light = { from: new Vector3(4, 7, 6).normalize(), direct: 0.42, above: 0.2, all: 0.62 }
/** The most light that falls anywhere, and how many steps of it a colour has. */
const brightest = light.all + light.above + light.direct
const lightSteps = 256
/** The view's opening in degrees, the room left round the model, and how clear a part is while another is pointed at. */
const look = { opening: 30, room: 1.03, behind: 0.32 }
/** How many sides something round has: more the larger it is in its model, and a ball never few, as its outline shows them all. */
const round = { least: 10, most: 48, growth: 90, ball: 22 }
/** A part's turning is followed in steps of this many degrees to see how much room it takes. */
const turnStep = 15
/** Below this many pixels of the canvas to each of the page's, a picture is drawn twice as fine, so that its edges are smooth. */
const fineDensity = 2

const radians = (degrees: number) => degrees * Math.PI / 180
const up = new Vector3(0, 1, 0)

function geometryOf(shape: ModelShape, size: number): BufferGeometry {
  const sides = (radius: number) => Math.round(Math.min(round.most, round.least + radius / size * round.growth))
  switch (shape.shape) {
    case 'box': return new BoxGeometry(...shape.size)
    case 'ball': {
      const around = Math.max(round.ball, sides(shape.radius))
      return new SphereGeometry(shape.radius, around, Math.ceil(around / 2))
    }
    case 'rod': {
      const length = new Vector3(...shape.from).distanceTo(new Vector3(...shape.to))
      return new CylinderGeometry(shape.tip ?? shape.radius, shape.radius, length, sides(shape.radius))
    }
    case 'ring': return new TorusGeometry(shape.radius, shape.bar, round.least, sides(shape.radius) * 2)
    case 'plate': {
      const plate = new ExtrudeGeometry(new Shape(shape.outline.map(([x, y]) => new Vector2(x, y))), { depth: shape.thickness, bevelEnabled: false })
      return plate.translate(0, 0, -shape.thickness / 2)
    }
  }
}
/** Turns what was made facing the reader (along z) to face along `axis`. */
function face(mesh: Mesh, axis: ModelAxis) {
  if (axis === 'x') mesh.rotation.y = Math.PI / 2
  if (axis === 'y') mesh.rotation.x = -Math.PI / 2
}

function meshOf(shape: ModelShape, size: number) {
  const mesh = new Mesh(geometryOf(shape, size), new MeshBasicMaterial({ color: colors[shape.color] }))
  if (shape.shape === 'rod') {
    const [from, to] = [new Vector3(...shape.from), new Vector3(...shape.to)]
    mesh.position.copy(from).add(to).multiplyScalar(0.5)
    mesh.quaternion.setFromUnitVectors(up, to.sub(from).normalize())
    return mesh
  }
  mesh.position.set(...shape.at)
  if (shape.shape === 'box') mesh.rotation.set(...(shape.turn ?? [0, 0, 0]).map(radians) as [number, number, number])
  else if (shape.shape !== 'ball') face(mesh, shape.axis)
  return mesh
}

/** The furthest any of the model reaches, before it is built in detail. */
function sizeOf(parts: readonly ModelPart[]) {
  const reach = parts.flatMap(({ shapes }) => shapes.flatMap(shape => {
    if (shape.shape === 'rod') return [shape.from, shape.to].map(at => Math.hypot(...at) + shape.radius)
    const own = shape.shape === 'box' ? Math.hypot(...shape.size) / 2 : shape.shape === 'plate' ? Math.max(...shape.outline.map(at => Math.hypot(...at))) : shape.radius
    return [Math.hypot(...shape.at) + own]
  }))
  return Math.max(...reach)
}

/** The pixel a colour gives in each step of light, as a canvas holds it: red in the lowest byte. */
function shadesOf(hex: number) {
  const color = new Color(hex)
  return Uint32Array.from({ length: lightSteps }, (_, step) => {
    const lit = step / (lightSteps - 1) * brightest
    const [red, green, blue] = [color.r, color.g, color.b].map(value => Math.round(Math.min(1, value * lit) ** (1 / 2.2) * 255)) as [number, number, number]
    return (255 << 24 | blue << 16 | green << 8 | red) >>> 0
  })
}

/** The paper every model is drawn on before it is laid on its own canvas, as pictures are drawn one after the other. */
let sheet: { context: CanvasRenderingContext2D; image: ImageData; raster: Raster } | undefined
function sheetOf(width: number, height: number) {
  if (sheet?.raster.width === width && sheet.raster.height === height) return sheet
  const context = sheet?.context ?? document.createElement('canvas').getContext('2d')!
  Object.assign(context.canvas, { width, height })
  const image = new ImageData(width, height)
  return sheet = { context, image, raster: { width, height, pixels: new Uint32Array(image.data.buffer), near: new Float32Array(width * height) } }
}

/** What reaches how far from the middle line of the model between two heights. */
interface Reach { radius: number; low: number; high: number }

/**
 * The scene of `parts`, each turned by the lesson between the degrees `turnsOf` says. Drawing it answers which part a place
 * on the picture shows.
 */
export function modelScene(parts: readonly ModelPart[], turnsOf: (part: string) => [number, number]) {
  const scene = new Scene()
  const size = sizeOf(parts)
  const groups = new Map(parts.map(part => {
    const about = new Vector3(...part.turns?.about ?? [0, 0, 0])
    const group = new Group()
    group.position.copy(about)
    const meshes = part.shapes.map(shape => {
      const mesh = meshOf(shape, size)
      mesh.position.sub(about)
      mesh.userData.part = part.id
      group.add(mesh)
      const corners = mesh.geometry.getAttribute('position')
      return {
        mesh, shades: shadesOf(colors[shape.color]), positions: corners.array, normals: mesh.geometry.getAttribute('normal').array,
        order: mesh.geometry.index?.array ?? Uint32Array.from({ length: corners.count }, (_, index) => index), corners: new Float32Array(corners.count * cornerNumbers),
      }
    })
    scene.add(group)
    return [part.id, { part, group, about, meshes }] as const
  }))
  const pose = (of: (part: string) => PartPose) => {
    for (const { part, group, about } of groups.values()) {
      const { rotate = 0, value = 0 } = of(part.id)
      // Clockwise as seen from the axis's far end, as a flat drawing turns on its page.
      if (part.turns) group.rotation[part.turns.axis] = -radians(rotate)
      group.position.copy(about)
      if (part.slides) group.position.add(new Vector3(...part.slides).multiplyScalar(value))
    }
    scene.updateMatrixWorld()
  }

  /** Everywhere the corners of the model come in its lesson, so that it keeps its size on the picture whatever its parts do. */
  function* places() {
    const at = new Vector3()
    for (const { part, group, meshes } of groups.values()) {
      const [least, most] = part.turns ? turnsOf(part.id) : [0, 0]
      const swing = Math.min(360, most - least)
      const turned = Array.from({ length: Math.ceil(swing / turnStep) + 1 }, (_, step) => Math.min(least + step * turnStep, least + swing))
      for (const rotate of turned) for (const value of part.slides ? [0, 1] : [0]) {
        pose(id => id === part.id ? { rotate, value } : {})
        group.updateMatrixWorld()
        for (const { mesh, positions } of meshes) for (let index = 0; index < positions.length; index += 3) yield at.fromArray(positions, index).applyMatrix4(mesh.matrixWorld)
      }
    }
  }
  const bounds = new Box3()
  for (const place of places()) bounds.expandByPoint(place)
  const center = bounds.getCenter(new Vector3())
  const reaches: Reach[] = []
  const layers = 48
  const layerHeight = Math.max(bounds.max.y - bounds.min.y, Number.EPSILON) / layers
  for (const { x, y, z } of places()) {
    const layer = Math.min(layers - 1, Math.floor((y - bounds.min.y) / layerHeight))
    const reach = reaches[layer] ??= { radius: 0, low: Infinity, high: -Infinity }
    reach.radius = Math.max(reach.radius, Math.hypot(x - center.x, z - center.z))
    reach.low = Math.min(reach.low, y - center.y)
    reach.high = Math.max(reach.high, y - center.y)
  }

  /** How far away the model fits the picture at `tilt`, from whichever side it is looked at, so that it keeps its size as it is turned round. */
  function distance(tilt: number, aspect: number) {
    const [level, rise, half] = [Math.cos(tilt), Math.sin(tilt), Math.tan(radians(look.opening / 2))]
    let away = 0
    // Some heights may have no corner.
    for (const { radius, low, high } of reaches.filter(Boolean)) for (const y of [low, high]) {
      for (const front of [radius, -radius]) away = Math.max(away, y * rise + front * level + Math.abs(y * level - front * rise) / half)
      away = Math.max(away, y * rise + radius * Math.hypot(level, 1 / (half * aspect)))
    }
    return away * look.room
  }

  const camera = new PerspectiveCamera(look.opening)
  const caster = new Raycaster()
  const [toView, toPlace, corner, normal] = [new Matrix4(), new Matrix4(), new Vector3(), new Vector3()]

  /**
   * Draws the model on `canvas`, `width` by `height` in its page's pixels with `density` of the canvas's to each, from
   * `viewpoint`, with each part as `of` says. While some parts are pointed at the others stand behind them, seen through.
   */
  function draw(canvas: HTMLCanvasElement, { width, height, density }: { width: number; height: number; density: number }, viewpoint: ModelViewpoint,
    of: (part: string) => PartPose, pointed: ReadonlySet<string>) {
    const [across, down] = [Math.round(width * density), Math.round(height * density)]
    if (canvas.width !== across || canvas.height !== down) Object.assign(canvas, { width: across, height: down })
    const context = canvas.getContext('2d')
    if (!context) return () => undefined
    pose(of)
    camera.aspect = width / height
    const [yaw, tilt] = [radians(viewpoint.yaw), radians(viewpoint.tilt)]
    camera.position.set(Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)).multiplyScalar(distance(tilt, camera.aspect)).add(center)
    // Straight from above or below, what is away from the reader is up.
    if (Math.abs(Math.cos(tilt)) < 1e-3) camera.up.set(-Math.sin(yaw) * Math.sign(tilt), 0, -Math.cos(yaw) * Math.sign(tilt))
    else camera.up.copy(up)
    camera.lookAt(center)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    const fine = density < fineDensity ? 2 : 1
    const { context: paper, image, raster } = sheetOf(across * fine, down * fine)
    const scale = raster.height / 2 / Math.tan(radians(look.opening / 2))
    function fill(part: string) {
      for (const { mesh, shades, positions, normals, order, corners } of groups.get(part)!.meshes) {
        toPlace.extractRotation(mesh.matrixWorld)
        toView.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld)
        for (let from = 0, to = 0; from < positions.length; from += 3, to += cornerNumbers) {
          corner.fromArray(positions, from).applyMatrix4(toView)
          normal.fromArray(normals, from).applyMatrix4(toPlace)
          const near = -1 / corner.z
          corners[to] = raster.width / 2 + corner.x * near * scale
          corners[to + 1] = raster.height / 2 - corner.y * near * scale
          corners[to + 2] = near
          corners[to + 3] = (light.all + light.above * normal.y + light.direct * Math.max(0, normal.dot(light.from))) / brightest
        }
        fillTriangles(raster, corners, order, shades)
      }
    }

    const clearness = (part: string) => (of(part).opacity ?? 1) * (pointed.size && !pointed.has(part) ? look.behind : 1)
    const ids = [...groups.keys()]
    // What stands behind the parts pointed at goes first. Otherwise what is whole does, and hides what is seen through behind it.
    const steps = [...new Set(ids.map(clearness))].filter(clear => clear > 0).sort((a, b) => pointed.size ? a - b : b - a)
    context.clearRect(0, 0, across, down)
    raster.near.fill(0)
    for (const clear of steps) {
      raster.pixels.fill(0)
      if (pointed.size) raster.near.fill(0)
      for (const part of ids) if (clearness(part) === clear) fill(part)
      paper.putImageData(image, 0, 0)
      context.globalAlpha = clear
      context.drawImage(paper.canvas, 0, 0, across, down)
    }
    context.globalAlpha = 1

    /** The part seen at a place of the picture, in shares of its width and height; one pointed at before one behind it. */
    return (x: number, y: number) => {
      caster.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), camera)
      const found = caster.intersectObjects(scene.children).map(({ object }) => object.userData.part as string).filter(part => clearness(part) > 0)
      return found.find(part => pointed.has(part)) ?? found[0]
    }
  }
  return { draw }
}
export type ModelScene = ReturnType<typeof modelScene>
