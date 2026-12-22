export type DuplicateCandidate = {
  identityKey: string;
  source: "existing_profile" | "same_batch";
  index?: number;
};

export type ConflictCandidate = {
  identityKey: string;
  reason: "different_value" | "stale_revision" | "invalid_relation";
  existingValue?: unknown;
  proposedValue?: unknown;
};

export interface DuplicateDetector<T> {
  identityKey(value: T): string;
  findExisting(value: T): Promise<boolean>;
}

export interface ConflictDetector<T> {
  findConflict(value: T): Promise<ConflictCandidate | null>;
}

export function normalizedIdentityKey(parts: readonly string[]): string {
  return parts
    .map((part) => part.normalize("NFKC").trim().toLocaleLowerCase().replace(/\s+/g, " "))
    .filter(Boolean)
    .join("|");
}

export function findBatchDuplicates(identityKeys: readonly string[]): DuplicateCandidate[] {
  const seen = new Map<string, number>();
  const duplicates: DuplicateCandidate[] = [];
  for (const [index, identityKey] of identityKeys.entries()) {
    const first = seen.get(identityKey);
    if (first === undefined) {
      seen.set(identityKey, index);
    } else {
      duplicates.push({ identityKey, source: "same_batch", index });
    }
  }
  return duplicates;
}
