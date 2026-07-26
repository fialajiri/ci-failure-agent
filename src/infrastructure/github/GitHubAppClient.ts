import { Octokit } from "@octokit/rest";
import { createAppAuth } from "@octokit/auth-app";
import AdmZip from "adm-zip";
import type {
  GitHubClient,
  JUnitReportFile,
  WorkflowJobSummary,
  WorkflowRunSummary,
} from "../../domain/ports/GitHubClient.js";

export type GitHubAppClientConfig = {
  appId: string;
  privateKey: string;
  installationId: string;
  owner: string;
  repo: string;
};

export class GitHubAppClient implements GitHubClient {
  private readonly octokit: Octokit;
  private readonly owner: string;
  private readonly repo: string;

  constructor(config: GitHubAppClientConfig) {
    this.owner = config.owner;
    this.repo = config.repo;
    this.octokit = new Octokit({
      authStrategy: createAppAuth,
      auth: {
        appId: config.appId,
        privateKey: config.privateKey,
        installationId: config.installationId,
      },
    });
  }

  async getWorkflowRun(runId: string): Promise<WorkflowRunSummary> {
    const { data } = await this.octokit.rest.actions.getWorkflowRun({
      owner: this.owner,
      repo: this.repo,
      run_id: Number(runId),
    });

    return {
      id: String(data.id),
      headSha: data.head_sha,
      name: data.name ?? "",
      conclusion: data.conclusion,
    };
  }

  async listJobsForRun(runId: string): Promise<WorkflowJobSummary[]> {
    const { data } = await this.octokit.rest.actions.listJobsForWorkflowRun({
      owner: this.owner,
      repo: this.repo,
      run_id: Number(runId),
    });

    return data.jobs.map((job) => ({
      id: String(job.id),
      name: job.name,
      conclusion: job.conclusion,
    }));
  }

  async downloadJobLog(jobId: string): Promise<string> {
    const { data } = await this.octokit.rest.actions.downloadJobLogsForWorkflowRun({
      owner: this.owner,
      repo: this.repo,
      job_id: Number(jobId),
    });

    return typeof data === "string" ? data : String(data);
  }

  async downloadJUnitReports(runId: string): Promise<JUnitReportFile[]> {
    const { data: artifactList } = await this.octokit.rest.actions.listWorkflowRunArtifacts({
      owner: this.owner,
      repo: this.repo,
      run_id: Number(runId),
    });

    const reports: JUnitReportFile[] = [];

    for (const artifact of artifactList.artifacts) {
      const { data } = await this.octokit.rest.actions.downloadArtifact({
        owner: this.owner,
        repo: this.repo,
        artifact_id: artifact.id,
        archive_format: "zip",
      });

      const zip = new AdmZip(Buffer.from(data as ArrayBuffer));
      for (const entry of zip.getEntries()) {
        if (entry.entryName.endsWith(".xml")) {
          reports.push({
            fileName: entry.entryName,
            xml: entry.getData().toString("utf-8"),
          });
        }
      }
    }

    return reports;
  }
}
