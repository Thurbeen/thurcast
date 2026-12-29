import { Refusal } from "./runner/queue.ts";

type Choice = { what: string; repeat: string };

export class RecordedButNotQueued extends Refusal {
  constructor({ what, repeat }: Choice, cause: unknown) {
    const why = cause instanceof Error ? cause.message : String(cause);
    super(`${what} is recorded, but its batch could not be queued: ${why}. ${repeat} to queue the batch`);
  }
}

export function queuedAfter<Queued>(choice: Choice, queue: () => Queued): Queued {
  try {
    return queue();
  } catch (cause) {
    throw new RecordedButNotQueued(choice, cause);
  }
}
