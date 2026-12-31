// Read-only: adds up what is on disk under a folder. One set of rules, used on one thread or on several.
import { lstatSync, readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { MessagePort, Worker } from 'node:worker_threads'
import type { ReadState } from '../shared/types.ts'

/** What a walk steps over. Paths, as the walk writes them. */
export interface Rules {
  never?: string[]
  /** Roots that belong to one specific part; a broader walk steps over them. */
  claimed?: string[]
  /** In this folder, names that match CHAT are not opened. */
  cachesDir?: string
}

/** Cache folders of chat apps are never opened: they can hold received files. */
export const CHAT = /wechat|xinwechat|wxwork|wecom|com\.tencent\.(xin|qq|wework)|^qq$|dingtalk|feishu|lark|telegram|whatsapp|slack|discord|signal|skype|teams/i

export const refused = (e: unknown) => ['EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')
export const missing = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')

/** Some folders of one job, for one thread. Other volumes than `dev` are not entered. */
interface Order {
  job: number
  dev: number
  dirs: string[]
  deadline: number
}

interface Found {
  job: number
  /** Without hard-linked files: those are in `links`, for whoever knows which were counted before. */
  bytes: number
  links: [key: string, bytes: number][]
  /** Folders found and not opened yet. */
  rest: string[]
  refused: string[]
  holes: boolean
  late: boolean
}

/** `near`: folders with something in them to step over. In all others, which is nearly all, no name has to be looked up. */
type Test = { skip: Set<string>; near: Set<string>; cachesDir: string }
const compile = (rules: Rules): Test => {
  const skip = [...(rules.never ?? []), ...(rules.claimed ?? [])]
  const cachesDir = rules.cachesDir ?? ''
  return { skip: new Set(skip), near: new Set([...skip.map((path) => dirname(path)), cachesDir]), cachesDir }
}

/** Reads folders for about `budget` ms, then hands back what is left. Symlinks are not followed. */
function look({ job, dev, dirs, deadline }: Order, { skip, near, cachesDir }: Test, budget: number): Found {
  const found: Found = { job, bytes: 0, links: [], rest: dirs, refused: [], holes: false, late: false }
  const stop = Date.now() + budget
  let visited = 0
  while (dirs.length) {
    const dir = dirs.pop()!
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch (e) {
      if (refused(e)) found.refused.push(dir)
      if (!missing(e)) found.holes = true
      continue
    }
    const check = near.has(dir)
    for (const name of names) {
      if ((++visited & 1023) === 0 && Date.now() > deadline) {
        found.late = true
        return found
      }
      const path = `${dir}/${name}`
      if (check && (skip.has(path) || (dir === cachesDir && CHAT.test(name)))) continue
      let st
      try {
        st = lstatSync(path)
      } catch (e) {
        if (!missing(e)) found.holes = true
        continue
      }
      if (st.dev !== dev) continue
      // An empty folder on APFS is always 64 bytes with two links to it. Nearly a quarter of a developer's folders are; opening them takes as long as opening full ones.
      if (st.isDirectory()) {
        if (st.nlink !== 2 || st.size !== 64) dirs.push(path)
      } else if (st.nlink > 1) found.links.push([`${st.dev}:${st.ino}`, st.blocks * 512])
      else found.bytes += st.blocks * 512
    }
    if (Date.now() > stop) break
  }
  return found
}

/** The other end of a thread: reads what it is told to until it is stopped. */
export function serve(port: MessagePort, rules: Rules) {
  const test = compile(rules)
  port.on('message', (order: Order) => port.postMessage(look(order, test, 30)))
}

/** Threads that read folders. Whoever makes a pool closes it. */
export class Pool {
  private workers: Worker[]
  /** Why the last thread was lost: with none left nothing can be read any more. */
  private broken?: Error
  private onFound: (worker: Worker, found: Found) => void = () => {}
  private onLost: (worker: Worker) => void = () => {}

  constructor(count: number, spawn: () => Worker) {
    this.workers = Array.from({ length: count }, () => {
      const worker = spawn()
      // A thread that dies says so twice: with the error, and when it is gone.
      const lose = (why: Error) => {
        if (!this.workers.includes(worker)) return
        this.workers = this.workers.filter((w) => w !== worker)
        this.broken = why
        this.onLost(worker)
      }
      worker.on('message', (found: Found) => this.onFound(worker, found))
      worker.on('error', lose)
      worker.on('exit', (code) => lose(new Error(`读取中断（${code}）`)))
      return worker
    })
  }

  /** Reads all jobs to the end, or until `deadline`. Jobs with something left to read are in what comes back. */
  read(jobs: Omit<Order, 'job' | 'deadline'>[], deadline: number, got: (found: Found) => void): Promise<Set<number>> {
    return new Promise((resolve, reject) => {
      if (!this.workers.length) return reject(this.broken)
      const todo = jobs.map((j, job) => ({ job, dev: j.dev, dirs: [...j.dirs] }))
      let idle = [...this.workers]
      /** What each thread is reading. It counts once it has been handed back, so what a dead one had can be read again. */
      const busy = new Map<Worker, Order>()
      const late = new Set<number>()
      const give = () => {
        if (Date.now() > deadline) for (const t of todo.splice(0)) late.add(t.job)
        while (idle.length && todo.length) {
          // The first job first, so that they finish more or less in order; a share of it, so that nobody waits.
          const next = todo[0]
          const dirs = next.dirs.splice(-Math.ceil(next.dirs.length / (idle.length + 1)))
          if (!next.dirs.length) todo.shift()
          const worker = idle.pop()!
          const order: Order = { job: next.job, dev: next.dev, dirs, deadline }
          busy.set(worker, order)
          worker.postMessage(order)
        }
        if (idle.length === this.workers.length) resolve(late)
      }
      const again = (job: number, dirs: string[]) => {
        const same = todo.find((t) => t.job === job)
        if (same) for (const dir of dirs) same.dirs.push(dir)
        else todo.unshift({ job, dev: jobs[job].dev, dirs })
      }
      this.onFound = (worker, found) => {
        busy.delete(worker)
        idle.push(worker)
        got(found)
        if (found.late) late.add(found.job)
        else if (found.rest.length) again(found.job, found.rest)
        give()
      }
      // The others read what it had. Only when none is left does the reading end with an error.
      this.onLost = (worker) => {
        idle = idle.filter((w) => w !== worker)
        const had = busy.get(worker)
        busy.delete(worker)
        if (!this.workers.length) return reject(this.broken)
        if (had) again(had.job, had.dirs)
        give()
      }
      give()
    })
  }

  close() {
    for (const worker of this.workers) void worker.terminate()
  }
}

export interface Size {
  bytes: number
  state: ReadState
}

interface Options {
  rules?: Rules
  deadline: number
  pool?: Pool
  /** Hard-linked files already counted. Without it each root is counted on its own. */
  seen?: Set<string>
  /** Told what the whole of it has come to so far, and which root that was about. */
  tick?: (bytes: number, root: number) => void
}

/** What the root itself is. Only a folder has something to walk. */
function top(root: string): { size: Size } | { dev: number } {
  try {
    const st = lstatSync(root)
    return st.isDirectory() ? { dev: st.dev } : { size: { bytes: st.blocks * 512, state: 'ok' } }
  } catch (e) {
    return { size: { bytes: 0, state: missing(e) ? 'absent' : 'denied' } }
  }
}

/** Size on disk of everything under one root, on this thread. */
export function measure(root: string, { rules = {}, deadline, seen = new Set(), tick }: Omit<Options, 'pool'>): Size {
  if (rules.never?.includes(root)) return { bytes: 0, state: 'absent' }
  const at = top(root)
  if ('size' in at) return at.size
  const test = compile(rules)
  const order = { job: 0, dev: at.dev, dirs: [root], deadline }
  let bytes = 0
  let holes = false
  while (order.dirs.length) {
    const found = look(order, test, 100)
    if (found.refused.includes(root)) return { bytes: 0, state: 'denied' }
    bytes += found.bytes + fresh(found.links, seen)
    holes ||= found.holes
    if (found.late || (found.rest.length && Date.now() > deadline)) return { bytes, state: 'timeout' }
    if (found.rest.length) tick?.(bytes, 0)
  }
  return { bytes, state: holes ? 'partial' : 'ok' }
}

/** The size of the links not counted before; from now on they are. */
function fresh(links: Found['links'], seen: Set<string>) {
  let bytes = 0
  for (const [key, size] of links) {
    if (seen.has(key)) continue
    seen.add(key)
    bytes += size
  }
  return bytes
}

/** Size on disk under each root, in the order given. With a pool they are read at the same time, and come to the same. */
export async function measureAll(roots: string[], options: Options): Promise<Size[]> {
  const { rules = {}, deadline, pool, seen, tick } = options
  let all = 0
  if (!pool)
    return roots.map((root, i) => {
      const size = measure(root, { rules, deadline, seen, tick: (bytes) => tick?.(all + bytes, i) })
      all += size.bytes
      tick?.(all, i)
      return size
    })

  const sizes: Size[] = roots.map(() => ({ bytes: 0, state: 'absent' }))
  const jobs: { root: number; dev: number; dirs: string[] }[] = []
  roots.forEach((root, i) => {
    if (rules.never?.includes(root)) return
    const at = top(root)
    if ('dev' in at) jobs.push({ root: i, dev: at.dev, dirs: [root] })
    else all += (sizes[i] = at.size).bytes
  })
  const parts = jobs.map(() => ({ bytes: 0, links: [] as Found['links'], holes: false, denied: false }))
  // For the running figure only: which root a shared file belongs to is settled at the end, in the order of the roots.
  const counted = new Set(seen)
  const late = await pool.read(jobs, deadline, (found) => {
    const part = parts[found.job]
    part.bytes += found.bytes
    for (const link of found.links) part.links.push(link)
    part.holes ||= found.holes
    part.denied ||= found.refused.includes(roots[jobs[found.job].root])
    all += found.bytes + fresh(found.links, counted)
    tick?.(all, jobs[found.job].root)
  })
  jobs.forEach(({ root }, i) => {
    const part = parts[i]
    if (part.denied) return void (sizes[root] = { bytes: 0, state: 'denied' })
    sizes[root] = { bytes: part.bytes + fresh(part.links, seen ?? new Set()), state: late.has(i) ? 'timeout' : part.holes ? 'partial' : 'ok' }
  })
  return sizes
}

/** Size of one file or folder, with the same rules as the analysis. */
export const sizeOf = (path: string): Size => measure(path, { deadline: Date.now() + 60_000 })

export function combine(states: ReadState[]): ReadState {
  const real = states.filter((s) => s !== 'absent')
  if (!real.length) return 'absent'
  if (real.includes('timeout')) return 'timeout'
  if (real.every((s) => s === 'denied')) return 'denied'
  return real.every((s) => s === 'ok') ? 'ok' : 'partial'
}
