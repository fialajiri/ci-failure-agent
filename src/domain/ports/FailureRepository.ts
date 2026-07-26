import type {
  Classification,
  FailureRecord,
  NewFailureRecord,
} from "../entities/FailureRecord.js";

export interface FailureRepository {
  save(record: NewFailureRecord): Promise<FailureRecord>;
  findByRunId(runId: string): Promise<FailureRecord[]>;
  saveClassification(id: string, classification: Classification): Promise<FailureRecord>;
}
