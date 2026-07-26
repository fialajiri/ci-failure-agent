#!/usr/bin/env node
import "dotenv/config";
import { readFileSync } from "node:fs";
import { Command } from "commander";
import { GitHubAppClient } from "../../infrastructure/github/GitHubAppClient.js";
import { SqliteFailureRepository } from "../../infrastructure/sqlite/SqliteFailureRepository.js";
import { AnthropicClassifier } from "../../infrastructure/anthropic/AnthropicClassifier.js";
import { ingestFailure } from "../../application/use-cases/ingestFailure.js";
import { classifyFailure } from "../../application/use-cases/classifyFailure.js";
import type { FailureRecord } from "../../domain/entities/FailureRecord.js";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function buildGitHubClient(): GitHubAppClient {
  return new GitHubAppClient({
    appId: requireEnv("GITHUB_APP_ID"),
    privateKey: readFileSync(requireEnv("GITHUB_APP_PRIVATE_KEY_PATH"), "utf-8"),
    installationId: requireEnv("GITHUB_APP_INSTALLATION_ID"),
    owner: requireEnv("DEMO_REPO_OWNER"),
    repo: requireEnv("DEMO_REPO_NAME"),
  });
}

function buildRepository(): SqliteFailureRepository {
  return new SqliteFailureRepository(process.env.DATABASE_PATH ?? "./data/failures.db");
}

function buildClassifier(): AnthropicClassifier {
  const model = process.env.CLASSIFIER_MODEL;
  return new AnthropicClassifier(model ? { model } : {});
}

function printRecord(record: FailureRecord): void {
  console.log(`\n— ${record.testName}`);
  console.log(`  job:        ${record.jobName}${record.shard ? ` (shard ${record.shard})` : ""}`);
  console.log(`  commit:     ${record.commitSha}`);
  console.log(`  error type: ${record.errorType ?? "(none)"}`);
  console.log(`  stack:      ${(record.stackTrace ?? "(none)").split("\n").slice(0, 3).join("\n              ")}`);
  if (record.category) {
    console.log(`  category:   ${record.category} (confidence ${record.confidence?.toFixed(2)})`);
    console.log(`  reasoning:  ${record.reasoning}`);
  }
}

const program = new Command();
program.name("ci-failure-agent").description("CI failure triage agent CLI");

program
  .command("triage")
  .argument("<runId>", "GitHub Actions workflow run id")
  .description("Ingest (if needed) and print the failure records for a run")
  .action(async (runId: string) => {
    const repository = buildRepository();
    const { records } = await ingestFailure(runId, {
      gitHub: buildGitHubClient(),
      repository,
    });

    if (records.length === 0) {
      console.log(`No failing tests found for run ${runId}.`);
      return;
    }

    const classifier = buildClassifier();
    const classifiedRecords = await Promise.all(
      records.map((record) => classifyFailure(record, { classifier, repository })),
    );

    console.log(`Run ${runId}: ${classifiedRecords.length} failing test(s)`);
    classifiedRecords.forEach(printRecord);
  });

program.parseAsync(process.argv);
