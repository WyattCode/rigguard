// Disk and plist work runs here so the window stays responsive.
import { parentPort, workerData } from 'node:worker_threads'
import { listBackground, readOnly, run, type AgentOptions } from '../engine/agents.ts'
import { cleanRule, measureRule } from '../engine/clean.ts'
import { analyzeSpace, type SpaceOptions } from '../engine/space.ts'
import type { CleanId } from '../shared/types.ts'

export type Task =
  | { kind: 'space'; options: SpaceOptions }
  | { kind: 'background'; options: AgentOptions }
  | { kind: 'measure' | 'clean'; ids: CleanId[]; home: string; sandbox: boolean }

function perform(task: Task) {
  if (task.kind === 'space') return analyzeSpace({ ...task.options, onDone: (id) => parentPort!.postMessage({ progress: id }) })
  if (task.kind === 'background') return listBackground(task.options)
  const options = { home: task.home, run: task.sandbox ? readOnly : run }
  return task.ids.map((id) => (task.kind === 'clean' ? cleanRule(id, options) : measureRule(id, options)))
}

parentPort!.postMessage({ result: perform(workerData as Task) })
