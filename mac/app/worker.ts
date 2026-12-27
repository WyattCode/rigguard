// Disk and plist reading runs here so the window stays responsive.
import { parentPort, workerData } from 'node:worker_threads'
import { listBackground, type AgentOptions } from '../engine/agents.ts'
import { analyzeSpace, type SpaceOptions } from '../engine/space.ts'

type Task = { kind: 'space'; options: SpaceOptions } | { kind: 'background'; options: AgentOptions }

const task = workerData as Task
const result =
  task.kind === 'space'
    ? analyzeSpace({ ...task.options, onDone: (id) => parentPort!.postMessage({ progress: id }) })
    : listBackground(task.options)
parentPort!.postMessage({ result })
