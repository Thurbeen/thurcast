import { isARelease } from "./runner/hold.ts";
import type { RecordedEvent } from "./runner/journal.ts";

type JobAsked = { isStopped: boolean; wasEverReleased: boolean; askedBy?: { batch: string; at: string } };
export type AskedAgain = (batch: string, jobKey: string, since: string) => boolean | "not recorded";

export function askedAgainByARelease(
  events: Pick<RecordedEvent, "type" | "subject" | "data" | "at">[],
  jobKeysOf: ReadonlyMap<string, ReadonlySet<string>>,
): AskedAgain {
  const jobs = new Map<string, JobAsked>();
  for (const { type, subject, data, at } of events) {
    if (isARelease(type)) {
      for (const jobKey of jobKeysOf.get(subject) ?? [])
        if (jobs.get(jobKey)?.isStopped)
          jobs.set(jobKey, { isStopped: false, wasEverReleased: true, askedBy: { batch: subject, at } });
    } else if (type.startsWith("thurcast.stage.")) {
      const jobKey = String(data.job_key);
      const wasEverReleased = jobs.get(jobKey)?.wasEverReleased ?? false;
      jobs.set(jobKey, { isStopped: type === "thurcast.stage.stopped", wasEverReleased });
    }
  }
  return (batch, jobKey, since) => {
    const job = jobs.get(jobKey);
    if (!job?.wasEverReleased) return "not recorded";
    return job.askedBy?.batch === batch && job.askedBy.at >= since;
  };
}
