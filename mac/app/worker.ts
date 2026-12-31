// Disk and plist work runs here so the window stays responsive.
import { availableParallelism } from 'node:os'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { listBackground, readOnly, run, type AgentOptions } from '../engine/agents.ts'
import { cleanRule, planRules, type Target } from '../engine/clean.ts'
import { analyzeSpace, type SpaceOptions } from '../engine/space.ts'
import { Pool, serve, type Rules } from '../engine/walk.ts'
import type { CleanId, CleanOutcome } from '../shared/types.ts'

export type Task =
  | { kind: 'space'; options: SpaceOptions }
  | { kind: 'background'; options: AgentOptions }
  | { kind: 'measure'; ids: CleanId[]; home: string; sandbox: boolean }
  | { kind: 'clean'; rules: { id: CleanId; targets: Target[] }[]; home: string; sandbox: boolean }
  /** One of the threads the others read with. */
  | { kind: 'walk'; rules: Rules }

/** More than eight get in each other's way; two cores are left for everything else. */
const pool = (rules: Rules) => new Pool(Math.min(8, Math.max(1, availableParallelism() - 2)), () => new Worker(__filename, { workerData: { kind: 'walk', rules } satisfies Task }))

async function perform(task: Exclude<Task, { kind: 'walk' }>) {
  if (task.kind === 'space') return analyzeSpace({ ...task.options, pool, onProgress: (progress) => parentPort!.postMessage({ progress }) })
  if (task.kind === 'background') return listBackground(task.options)
  const options = { home: task.home, run: task.sandbox ? readOnly : run }
  const threads = pool({})
  try {
    if (task.kind === 'measure') return await planRules(task.ids, options, threads)
    // One rule after the other: what is deleted is written down rule by rule.
    const outcomes: CleanOutcome[] = []
    for (const { id, targets } of task.rules) {
      const outcome = await cleanRule(id, options, targets, threads).catch((): CleanOutcome => ({ id, freed: 0, failed: targets.length }))
      outcomes.push(outcome)
      parentPort!.postMessage({ progress: outcome })
    }
    return outcomes
  } finally {
    threads.close()
  }
}

const task = workerData as Task
if (task.kind === 'walk') serve(parentPort!, task.rules)
else void perform(task).then((result) => parentPort!.postMessage({ result }))
