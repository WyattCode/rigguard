// Liquid Glass, as far as a web page can go: Electron offers no way to put Apple's own material behind one button.
// The edge of a control bends what is behind it, the way a drop of clear glass does, and light gathers under the pointer.

/** Everything that floats over the page. Lists and text are the page itself, and are never glass. */
const FLOATS = '.nav, .sheet'
const LIT = '.btn'
const SVG = 'http://www.w3.org/2000/svg'

export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

let defs: SVGSVGElement
const uses = new Map<string, number>()

const maps = new Map<string, string>()
/** Drawn once for a size: every page has the same toolbar, and drawing it again would hold up the first frame of the move. */
function edgeMap(...size: [number, number, number, number]): string {
  const key = size.join()
  if (!maps.has(key)) maps.set(key, drawMap(...size))
  return maps.get(key)!
}

/** How far, and which way, each point near the edge looks aside: red is across, green is down. */
function drawMap(w: number, h: number, r: number, bezel: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2
      const py = y + 0.5 - h / 2
      const qx = Math.abs(px) - (w / 2 - r)
      const qy = Math.abs(py) - (h / 2 - r)
      const ox = Math.max(qx, 0)
      const oy = Math.max(qy, 0)
      const out = Math.hypot(ox, oy)
      const depth = r - out - Math.min(Math.max(qx, qy), 0)
      const bend = Math.max(0, 1 - Math.max(0, depth) / bezel) ** 2.5
      // Straight in from the nearest edge.
      const nx = out > 0 ? (ox / out) * Math.sign(px) : qx > qy ? Math.sign(px) : 0
      const ny = out > 0 ? (oy / out) * Math.sign(py) : qx > qy ? 0 : Math.sign(py)
      image.data.set([128 - nx * bend * 127, 128 - ny * bend * 127, 128, 255], 4 * (y * w + x))
    }
  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

function part(name: string, attrs: Record<string, string | number>) {
  const el = document.createElementNS(SVG, name)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}

/** How wide the bent edge is, how far it bends, and how much is blurred. Large pieces are thicker: they carry words. */
const CUT = { panel: { bezel: 18, bend: 50, blur: 16 }, control: { bezel: 11, bend: 26, blur: 5 } }
type Kind = keyof typeof CUT

/** The filter for one size of glass; controls of the same size share it. */
function lens(w: number, h: number, r: number, kind: Kind): string {
  const cut = CUT[kind]
  const id = `lens-${kind}-${w}-${h}-${r}`
  uses.set(id, (uses.get(id) ?? 0) + 1)
  if (document.getElementById(id)) return id
  const box = { x: 0, y: 0, width: w, height: h }
  const filter = part('filter', { id, ...box, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })
  filter.append(
    part('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: cut.blur, result: 'soft' }),
    part('feImage', { ...box, href: edgeMap(w, h, r, Math.min(Math.max(r, 1), cut.bezel)), result: 'map' }),
    part('feDisplacementMap', { in: 'soft', in2: 'map', scale: cut.bend, xChannelSelector: 'R', yChannelSelector: 'G' }),
  )
  defs.append(filter)
  return id
}

function release(id?: string) {
  if (!id) return
  const left = (uses.get(id) ?? 1) - 1
  if (left > 0) return uses.set(id, left)
  uses.delete(id)
  document.getElementById(id)?.remove()
}

/** Gives every control that floats its lens, now and as they come and go, and lets light follow the pointer. */
export function startGlass() {
  defs = part('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' }) as SVGSVGElement
  document.body.append(defs)

  const worn = new WeakMap<Element, string>()
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>()
  const fit = (el: HTMLElement) => {
    release(worn.get(el))
    worn.delete(el)
    const w = el.offsetWidth
    const h = el.offsetHeight
    if (!el.isConnected || !w || !h) return
    const id = lens(w, h, Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, Math.floor(h / 2), Math.floor(w / 2)), el.matches('.sheet') ? 'panel' : 'control')
    worn.set(el, id)
    el.style.setProperty('--lens', `url(#${id})`)
  }
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const el = target as HTMLElement
      clearTimeout(timers.get(el))
      if (!worn.has(el)) {
        fit(el)
        continue
      }
      // A lens fits one size only. While the control is changing size it is plain frosted glass.
      el.style.removeProperty('--lens')
      timers.set(el, setTimeout(() => fit(el), 120))
    }
  })
  const seen = new WeakSet<Element>()
  const find = (root: Element) => {
    for (const el of [root, ...root.querySelectorAll(FLOATS)]) {
      if (seen.has(el) || !el.matches(FLOATS)) continue
      seen.add(el)
      sizes.observe(el)
    }
  }
  find(document.body)
  new MutationObserver((changes) => {
    for (const change of changes) for (const node of change.addedNodes) if (node instanceof Element) find(node)
  }).observe(document.body, { childList: true, subtree: true })

  const html = document.documentElement
  document.addEventListener(
    'pointermove',
    (e) => {
      const el = (e.target as Element).closest?.<HTMLElement>(LIT)
      if (!el) return
      const box = el.getBoundingClientRect()
      el.style.setProperty('--mx', `${e.clientX - box.left}px`)
      el.style.setProperty('--my', `${e.clientY - box.top}px`)
    },
    { passive: true },
  )
  // The balloon hangs still while another app is in front: nobody is looking, and drawing it costs power.
  const rest = () => (document.hasFocus() ? delete html.dataset.idle : (html.dataset.idle = ''))
  window.addEventListener('focus', rest)
  window.addEventListener('blur', rest)
  // The ring that shows where the keyboard is appears once the keyboard is used, and goes when the mouse is.
  document.addEventListener('keydown', (e) => /^(Tab|Enter| |Arrow.*|Home|End)$/.test(e.key) && !e.metaKey && (html.dataset.keys = ''), true)
  document.addEventListener('pointerdown', () => delete html.dataset.keys, true)
  // Return presses a button without ever showing it pressed.
  document.addEventListener('keydown', (e) => {
    const el = e.key === 'Enter' && !e.repeat && (e.target as Element).closest?.<HTMLElement>('.btn, .sw')
    if (el && !still() && !el.hasAttribute('aria-disabled')) el.animate({ scale: ['1', '0.94', '1'] }, { duration: 260, easing: 'ease-out' })
  })
}
