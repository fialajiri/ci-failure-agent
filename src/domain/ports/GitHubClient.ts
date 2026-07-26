export type WorkflowRunSummary = {
  id: string;
  headSha: string;
  name: string;
  conclusion: string | null;
};

export type WorkflowJobSummary = {
  id: string;
  name: string;
  conclusion: string | null;
};

export type JUnitReportFile = {
  fileName: string;
  xml: string;
};

export interface GitHubClient {
  getWorkflowRun(runId: string): Promise<WorkflowRunSummary>;
  listJobsForRun(runId: string): Promise<WorkflowJobSummary[]>;
  downloadJobLog(jobId: string): Promise<string>;
  downloadJUnitReports(runId: string): Promise<JUnitReportFile[]>;
}
