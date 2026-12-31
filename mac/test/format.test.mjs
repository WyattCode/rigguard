import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayText, reason } from '../ui/format.ts'

test('a day is named so that no two days share a name', () => {
  const now = new Date()
  const at = (years, days) => new Date(now.getFullYear() - years, now.getMonth(), now.getDate() - days, 12).getTime()
  assert.equal(dayText(at(0, 0)), '今天')
  assert.equal(dayText(at(0, 1)), '昨天')
  const old = new Date(at(1, 0))
  assert.equal(dayText(at(1, 0)), `${old.getFullYear()} 年 ${old.getMonth() + 1} 月 ${old.getDate()} 日`)
  assert.notEqual(dayText(at(1, 0)), dayText(at(2, 0)))
})

test('a reason is one sentence, without what Electron puts in front of it', () => {
  assert.equal(reason(new Error("Error invoking remote method 'close': Error: 上一个操作还没有完成")), '上一个操作还没有完成。')
  assert.equal(reason(new Error("Error invoking remote method 'clean': TypeError: x")), 'x。')
  assert.equal(reason('读不到。'), '读不到。')
})
