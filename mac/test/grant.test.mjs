import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse, past, spot } from '../shared/grant.ts'

test('with nothing remembered, permission was never given', () => {
  assert.equal(past(null, '0.1.15'), 'never')
  assert.equal(past({ had: false, version: '0.1.15', returning: false }, '0.1.15'), 'never')
})

test('permission that worked in an earlier version is lost by the update', () => {
  assert.equal(past({ had: true, version: '0.1.14', returning: false }, '0.1.15'), 'lost')
  assert.equal(past({ had: true, version: '0.1.14', returning: true }, '0.1.15'), 'lost')
})

test('permission that worked in this very version was switched off by hand: the first-time words fit', () => {
  assert.equal(past({ had: true, version: '0.1.15', returning: true }, '0.1.15'), 'never')
})

test('an install that was here before the record existed may have had it', () => {
  assert.equal(past({ had: false, version: '0.1.15', returning: true }, '0.1.15'), 'maybe')
  // It stays so in later versions, until reading works once.
  assert.equal(past({ had: false, version: '0.1.15', returning: true }, '0.1.16'), 'maybe')
})

test('a record that cannot be read counts as none', () => {
  assert.equal(parse(null), null)
  assert.equal(parse(''), null)
  assert.equal(parse('{'), null)
  assert.equal(parse('null'), null)
  assert.equal(parse('{"had":"yes","version":"1"}'), null)
  assert.equal(parse('{"had":true}'), null)
  assert.deepEqual(parse('{"had":true,"version":"0.1.14"}'), { had: true, version: '0.1.14', returning: false })
  assert.deepEqual(parse('{"had":false,"version":"0.1.15","returning":true,"extra":1}'), { had: false, version: '0.1.15', returning: true })
})

test('where the app runs from', () => {
  assert.equal(spot(true, true), 'applications')
  // Applications wins even when it cannot be written, as for a user without admin rights.
  assert.equal(spot(true, false), 'applications')
  assert.equal(spot(false, false), 'image')
  assert.equal(spot(false, true), 'elsewhere')
})
