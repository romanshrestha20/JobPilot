import type { AiDataClassification, TaskProviderName, TaskRoutingEntry } from "./task-routing";
import type { AiTask } from "./types";

/** Immutable routing facts a queued task must carry in persistence, not in an ids-only payload. */
export type ProviderSnapshot = {
  task: AiTask;
  provider: TaskProviderName;
  model: string | null;
  dataClassification: AiDataClassification;
  policyVersion: string;
};

export function snapshotForTask(entry: TaskRoutingEntry): ProviderSnapshot {
  return {
    task: entry.task,
    provider: entry.provider,
    model: entry.model,
    dataClassification: entry.dataClassification,
    policyVersion: entry.policyVersion,
  };
}

export function sameProviderSnapshot(a: ProviderSnapshot, b: ProviderSnapshot): boolean {
  return (
    a.task === b.task &&
    a.provider === b.provider &&
    a.model === b.model &&
    a.dataClassification === b.dataClassification &&
    a.policyVersion === b.policyVersion
  );
}
