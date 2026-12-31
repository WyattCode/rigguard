let active = false;
const idleWaiters = new Set<() => void>();

export function operationIdle(): Promise<void> {
  if (!active) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.add(resolve));
}

export function isOperationActive(): boolean {
  return active;
}

/** Changes being made right now; background and window operations share this lock. */
export function tryBeginOperation(): boolean {
  if (active) return false;
  active = true;
  return true;
}

export function endOperation(): void {
  if (!active) throw new Error('操作锁状态无效');
  active = false;
  const waiters = [...idleWaiters];
  idleWaiters.clear();
  for (const resolve of waiters) resolve();
}

let readQueue: Promise<void> = Promise.resolve();

/** Serialize read-only work behind the same lock used by destructive operations. */
export function enqueueReadOperation<T>(task: () => Promise<T>): Promise<T> {
  const next = readQueue.then(async () => {
    for (;;) {
      await operationIdle();
      if (tryBeginOperation()) break;
    }
    try {
      return await task();
    } finally {
      endOperation();
    }
  });
  readQueue = next.then(() => undefined, () => undefined);
  return next;
}
