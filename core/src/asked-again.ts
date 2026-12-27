import { isARelease } from "./runner/hold.ts";
import type { RecordedEvent } from "./runner/journal.ts";

type Job = { waitsSinceAStop: boolean; wasEverAskedFor: boolean; askedAt: Map<string, string> };
export type AskedAgain = (batch: string, jobKey: string, since: string) => boolean | "not recorded";

export function askedAgainByARelease(
  events: Pick<RecordedEvent, "type" | "subject" | "data" | "at">[],
  jobKeysShownNow: ReadonlyMap<string, ReadonlySet<string>>,
): AskedAgain {
  const jobs = new Map<string, Job>();
  const askedBy = ({ subject, data }: Pick<RecordedEvent, "subject" | "data">): string[] =>
    Array.isArray(data.asked_job_keys)
      ? data.asked_job_keys.map(String)
      : [...(jobKeysShownNow.get(subject) ?? [])].filter((jobKey) => jobs.get(jobKey)?.waitsSinceAStop);
  for (const { type, subject, data, at } of events) {
    if (isARelease(type)) {
      for (const jobKey of askedBy({ subject, data })) {
        const { waitsSinceAStop = false, askedAt = new Map() } = jobs.get(jobKey) ?? {};
        jobs.set(jobKey, { waitsSinceAStop, wasEverAskedFor: true, askedAt: askedAt.set(subject, at) });
      }
    } else if (type.startsWith("thurcast.stage.")) {
      const jobKey = String(data.job_key);
      const wasEverAskedFor = jobs.get(jobKey)?.wasEverAskedFor ?? false;
      jobs.set(jobKey, { waitsSinceAStop: type === "thurcast.stage.stopped", wasEverAskedFor, askedAt: new Map() });
    }
  }
  return (batch, jobKey, since) => {
    const job = jobs.get(jobKey);
    if (!job?.wasEverAskedFor) return "not recorded";
    const askedAt = job.askedAt.get(batch);
    return askedAt !== undefined && askedAt >= since;
  };
}
