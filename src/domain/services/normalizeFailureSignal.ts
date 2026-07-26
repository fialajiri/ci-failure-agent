import type { FailureRecord } from "../entities/FailureRecord.js";

export type NormalizedFailureSignal = {
  testName: string;
  errorType: string;
  normalizedStackTrace: string;
};

const ANSI_ESCAPE_PATTERN = /\x1B\[[0-9;]*[a-zA-Z]/g;

export function normalizeFailureSignal(record: FailureRecord): NormalizedFailureSignal {
  return {
    testName: record.testName,
    errorType: record.errorType ?? "UnknownError",
    normalizedStackTrace: normalizeStackTrace(record.stackTrace ?? ""),
  };
}

function normalizeStackTrace(rawStackTrace: string): string {
  return rawStackTrace
    .replace(ANSI_ESCAPE_PATTERN, "")
    .split("\n")
    .map((line) => line.replace(/^.*\/(?=[^/]+:\d+:\d+\)?$)/, ""))
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
}
