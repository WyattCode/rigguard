// A reading thread on its own, for the tests. In the app the same is done by app/worker.ts.
import { parentPort, workerData } from 'node:worker_threads'
import { serve, type Rules } from '../engine/walk.ts'

serve(parentPort!, workerData as Rules)
