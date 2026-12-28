// Disk and plist work runs here so the window stays responsive.
import { parentPort, workerData } from 'node:worker_threads'
import { listBackground, readOnly, run, type AgentOptions } from '../engine/agents.ts'
import { cleanRule, planRule, type Target } from '../engine/clean.ts'
import { analyzeSpace, type SpaceOptions } from '../engine/space.ts'
import type { CleanId } from '../shared/types.ts'

export type Task =
  | { kind: 'space'; options: SpaceOptions }
  | { kind: 'background'; options: AgentOptions }
  | { kind: 'measure'; ids: CleanId[]; home: string; sandbox: boolean }
  | { kind: 'clean'; rules: { id: CleanId; targets: Target[] }[]; home: string; sandbox: boolean }

function perform(task: Task) {
  if (task.kind === 'space') return analyzeSpace({ ...task.options, onProgress: (progress) => parentPort!.postMessage({ progress }) })
  if (task.kind === 'background') return listBackground(task.options)
  const options = { home: task.home, run: task.sandbox ? readOnly : run }
  if (task.kind === 'measure') return task.ids.map((id) => planRule(id, options))
  return task.rules.map(({ id, targets }) => {
    try {
      return cleanRule(id, options, targets)
    } catch {
      return { id, freed: 0, failed: targets.length }
    }
  })
}

parentPort!.postMessage({ result: perform(workerData as Task) })
