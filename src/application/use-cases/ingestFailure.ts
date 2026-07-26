import { XMLParser } from "fast-xml-parser";
import type { GitHubClient, WorkflowJobSummary } from "../../domain/ports/GitHubClient.js";
import type { FailureRepository } from "../../domain/ports/FailureRepository.js";
import type { FailureRecord, NewFailureRecord } from "../../domain/entities/FailureRecord.js";

export type IngestFailureDeps = {
  gitHub: GitHubClient;
  repository: FailureRepository;
};

export type IngestFailureResult = {
  runId: string;
  records: FailureRecord[];
};

export async function ingestFailure(
  runId: string,
  deps: IngestFailureDeps,
): Promise<IngestFailureResult> {
  const existing = await deps.repository.findByRunId(runId);
  if (existing.length > 0) {
    return { runId, records: existing };
  }

  const run = await deps.gitHub.getWorkflowRun(runId);
  const [jobs, reports] = await Promise.all([
    deps.gitHub.listJobsForRun(runId),
    deps.gitHub.downloadJUnitReports(runId),
  ]);

  const jobLogCache = new Map<string, string>();
  const records: FailureRecord[] = [];

  for (const report of reports) {
    const shard = extractShard(report.fileName);
    const job = matchJobForShard(jobs, shard);
    const log = job ? await getJobLog(job.id, deps.gitHub, jobLogCache) : "";

    for (const failure of extractFailingTestCases(report.xml)) {
      const newRecord: NewFailureRecord = {
        runId,
        jobName: job?.name ?? "unknown",
        shard,
        testName: failure.name,
        errorType: failure.errorType,
        stackTrace: failure.stackTrace,
        rawLog: log,
        commitSha: run.headSha,
        timestamp: new Date().toISOString(),
      };
      records.push(await deps.repository.save(newRecord));
    }
  }

  return { runId, records };
}

function extractShard(fileName: string): string | null {
  const match = /shard[-_]?(\d+)/i.exec(fileName);
  return match?.[1] ?? null;
}

function matchJobForShard(
  jobs: WorkflowJobSummary[],
  shard: string | null,
): WorkflowJobSummary | null {
  if (jobs.length === 0) return null;
  if (shard === null) return jobs[0] ?? null;
  return jobs.find((job) => job.name.includes(shard)) ?? jobs[0] ?? null;
}

async function getJobLog(
  jobId: string,
  gitHub: GitHubClient,
  cache: Map<string, string>,
): Promise<string> {
  const cached = cache.get(jobId);
  if (cached !== undefined) return cached;
  const log = await gitHub.downloadJobLog(jobId);
  cache.set(jobId, log);
  return log;
}

type ParsedFailure = {
  name: string;
  errorType: string | null;
  stackTrace: string | null;
};

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
});

function toArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function extractFailingTestCases(xml: string): ParsedFailure[] {
  const parsed = xmlParser.parse(xml) as Record<string, unknown>;
  const root = (parsed.testsuites ?? parsed) as Record<string, unknown>;
  const failures: ParsedFailure[] = [];

  for (const suite of toArray(root.testsuite as unknown)) {
    const suiteObj = suite as Record<string, unknown>;
    for (const testCase of toArray(suiteObj.testcase as unknown)) {
      const testCaseObj = testCase as Record<string, unknown>;
      const failureNode = testCaseObj.failure;
      if (!failureNode) continue;

      const failure = (Array.isArray(failureNode) ? failureNode[0] : failureNode) as Record<
        string,
        unknown
      >;
      const classname = testCaseObj["@_classname"] as string | undefined;
      const name = testCaseObj["@_name"] as string;

      failures.push({
        name: classname ? `${classname} > ${name}` : name,
        errorType: (failure["@_type"] as string | undefined) ?? null,
        stackTrace:
          (failure["#text"] as string | undefined) ??
          (failure["@_message"] as string | undefined) ??
          null,
      });
    }
  }

  return failures;
}
