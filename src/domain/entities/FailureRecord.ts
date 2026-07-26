export type FailureCategory = "flaky" | "regression" | "infra";

export type FailureRecord = {
  id: string;
  runId: string;
  jobName: string;
  shard: string | null;
  testName: string;
  errorType: string | null;
  stackTrace: string | null;
  rawLog: string;
  commitSha: string;
  timestamp: string;
  category: FailureCategory | null;
  confidence: number | null;
  reasoning: string | null;
  embedding: number[] | null;
};

export type NewFailureRecord = Omit<
  FailureRecord,
  "id" | "category" | "confidence" | "reasoning" | "embedding"
>;

export type Classification = {
  category: FailureCategory;
  confidence: number;
  reasoning: string;
};
