import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { FailureRepository } from "../../domain/ports/FailureRepository.js";
import type {
  Classification,
  FailureRecord,
  FailureCategory,
  NewFailureRecord,
} from "../../domain/entities/FailureRecord.js";

type FailureRow = {
  id: string;
  run_id: string;
  job_name: string;
  shard: string | null;
  test_name: string;
  error_type: string | null;
  stack_trace: string | null;
  raw_log: string;
  commit_sha: string;
  timestamp: string;
  category: string | null;
  confidence: number | null;
  reasoning: string | null;
  embedding: string | null;
};

export class SqliteFailureRepository implements FailureRepository {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS failure_records (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        job_name TEXT NOT NULL,
        shard TEXT,
        test_name TEXT NOT NULL,
        error_type TEXT,
        stack_trace TEXT,
        raw_log TEXT NOT NULL,
        commit_sha TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        category TEXT,
        confidence REAL,
        reasoning TEXT,
        embedding TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_failure_records_run_id ON failure_records(run_id);
    `);
  }

  async save(record: NewFailureRecord): Promise<FailureRecord> {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO failure_records
          (id, run_id, job_name, shard, test_name, error_type, stack_trace, raw_log, commit_sha, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        record.runId,
        record.jobName,
        record.shard,
        record.testName,
        record.errorType,
        record.stackTrace,
        record.rawLog,
        record.commitSha,
        record.timestamp,
      );

    return {
      ...record,
      id,
      category: null,
      confidence: null,
      reasoning: null,
      embedding: null,
    };
  }

  async findByRunId(runId: string): Promise<FailureRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM failure_records WHERE run_id = ? ORDER BY test_name`)
      .all(runId) as FailureRow[];

    return rows.map(toFailureRecord);
  }

  async saveClassification(
    id: string,
    classification: Classification,
  ): Promise<FailureRecord> {
    this.db
      .prepare(
        `UPDATE failure_records SET category = ?, confidence = ?, reasoning = ? WHERE id = ?`,
      )
      .run(classification.category, classification.confidence, classification.reasoning, id);

    const row = this.db.prepare(`SELECT * FROM failure_records WHERE id = ?`).get(id) as
      | FailureRow
      | undefined;

    if (!row) {
      throw new Error(`No failure record found with id ${id}`);
    }

    return toFailureRecord(row);
  }
}

function toFailureRecord(row: FailureRow): FailureRecord {
  return {
    id: row.id,
    runId: row.run_id,
    jobName: row.job_name,
    shard: row.shard,
    testName: row.test_name,
    errorType: row.error_type,
    stackTrace: row.stack_trace,
    rawLog: row.raw_log,
    commitSha: row.commit_sha,
    timestamp: row.timestamp,
    category: row.category as FailureCategory | null,
    confidence: row.confidence,
    reasoning: row.reasoning,
    embedding: row.embedding ? (JSON.parse(row.embedding) as number[]) : null,
  };
}
