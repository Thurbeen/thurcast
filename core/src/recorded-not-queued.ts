import { Refusal } from "./runner/queue.ts";

type Choice = { what: string; repeat: string };

function reasonOf(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const { code, path, message } = cause as NodeJS.ErrnoException;
  return code && path ? `the queue cannot be written (${code})` : message;
}

export class RecordedButNotQueued extends Refusal {
  constructor({ what, repeat }: Choice, cause: unknown) {
    super(`${what} is recorded, but its batch could not be queued: ${reasonOf(cause)}. ${repeat} to queue the batch`);
  }
}

export function queuedAfter<Queued>(choice: Choice, queue: () => Queued): Queued {
  try {
    return queue();
  } catch (cause) {
    throw new RecordedButNotQueued(choice, cause);
  }
}
