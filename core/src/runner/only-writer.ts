import { runnerLockName, tryLock } from "./lock.ts";
import { assertRunnerStore, Refusal } from "./queue.ts";

const TO_STOP_A_BATCH = "it kills nothing: end that runner first, then stop the batch";

export async function asTheOnlyWriter<T>(
  store: string,
  holder: string,
  work: () => T | Promise<T>,
  whenHeld = TO_STOP_A_BATCH,
): Promise<T> {
  assertRunnerStore(store);
  const storeLock = await tryLock(runnerLockName(store), holder);
  if ("heldBy" in storeLock) throw new Refusal(`a runner is working on ${store} (${storeLock.heldBy}); ${whenHeld}`);
  try {
    return await work();
  } finally {
    await storeLock.release();
  }
}
