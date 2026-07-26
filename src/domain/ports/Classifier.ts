import type { Classification } from "../entities/FailureRecord.js";
import type { NormalizedFailureSignal } from "../services/normalizeFailureSignal.js";

export interface Classifier {
  classify(signal: NormalizedFailureSignal): Promise<Classification>;
}
