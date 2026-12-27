import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isRefused } from '../app/args.ts'

test('options are refused however they are written; what macOS adds is not', () => {
  for (const bad of ['--gpu-launcher=/tmp/x', ' --gpu-launcher=/tmp/x', '\t-inspect', '\n\v\f\r--remote-debugging-port=1', '--'])
    assert.ok(isRefused(bad), JSON.stringify(bad))
  for (const fine of ['-psn_0_12345', '-AppleLanguages', '(zh-Hans)', '-NSDocumentRevisionsDebugMode', 'YES'])
    assert.ok(!isRefused(fine), fine)
})
