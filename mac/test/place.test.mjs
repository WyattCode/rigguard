import assert from 'node:assert/strict'
import { test } from 'node:test'
import { around, placeCard, stepFrom } from '../shared/place.ts'

const card = { width: 400, height: 420 }
const area = { x: 0, y: 25, width: 1470, height: 865 }

test('the card sits right of System Settings, level with its bottom', () => {
  assert.deepEqual(placeCard({ x: 100, y: 80, width: 720, height: 700 }, card, area), { x: 832, y: 360, side: 'right' })
})

test('with no room on the right it goes to the left', () => {
  assert.deepEqual(placeCard({ x: 700, y: 80, width: 720, height: 700 }, card, area), { x: 288, y: 360, side: 'left' })
})

test('with no room on either side it goes below, or else over the right end, clear of the list buttons', () => {
  assert.deepEqual(placeCard({ x: 300, y: 40, width: 900, height: 300 }, card, area), { x: 800, y: 352, side: 'below' })
  assert.deepEqual(placeCard({ x: 300, y: 80, width: 900, height: 750 }, card, area), { x: 800, y: 410, side: 'over' })
})

test('it never leaves the screen', () => {
  const small = { x: 0, y: 25, width: 700, height: 500 }
  assert.deepEqual(placeCard({ x: -300, y: -200, width: 720, height: 100 }, card, small), { x: 20, y: 33, side: 'below' })
  assert.deepEqual(placeCard({ x: 600, y: 700, width: 720, height: 700 }, card, small), { x: 188, y: 97, side: 'left' })
})

test('a file picker over System Settings pushes the card further out', () => {
  const main = { x: 123, y: 75, width: 740, height: 757 }
  const picker = { x: 520, y: 164, width: 880, height: 448 }
  assert.deepEqual(around([picker, main]), { x: 123, y: 75, width: 1277, height: 757 })
  assert.equal(placeCard(around([picker, main]), card, { x: 0, y: 30, width: 1920, height: 983 }).x, 1412)
})

// The windows System Settings showed while access was granted on macOS 27.3, as recorded.
test('each dialog macOS puts up is told apart', () => {
  const win = (x, y, width, height, layer = 0) => ({ x, y, width, height, layer })
  const main = win(123, 75, 740, 757)
  assert.equal(stepFrom([main]), 'list')
  assert.equal(stepFrom([win(520, 163, 880, 448, 8), main]), 'picker')
  assert.equal(stepFrom([win(223, 311, 540, 284), main]), 'bypass')
  assert.equal(stepFrom([win(223, 199, 540, 509), main]), 'confirm')
  assert.equal(stepFrom([win(223, 127, 540, 742), main]), 'confirm')
  assert.equal(stepFrom([win(363, 276, 260, 354), win(223, 127, 540, 742), main]), 'password')
  assert.equal(stepFrom([win(363, 376, 260, 155), main]), 'quit')
  assert.equal(stepFrom([]), 'list')
})
