import type { Classifier } from "../../domain/ports/Classifier.js";
import type { FailureRepository } from "../../domain/ports/FailureRepository.js";
import type { FailureRecord } from "../../domain/entities/FailureRecord.js";
import { normalizeFailureSignal } from "../../domain/services/normalizeFailureSignal.js";

export type ClassifyFailureDeps = {
  classifier: Classifier;
  repository: FailureRepository;
};

export async function classifyFailure(
  record: FailureRecord,
  deps: ClassifyFailureDeps,
): Promise<FailureRecord> {
  if (record.category !== null) {
    return record;
  }

  const signal = normalizeFailureSignal(record);
  const classification = await deps.classifier.classify(signal);
  return deps.repository.saveClassification(record.id, classification);
}
