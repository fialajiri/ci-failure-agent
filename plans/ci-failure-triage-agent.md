# Plan: CI Failure Triage Agent

> Source: project brief pasted into conversation on 2026-07-26 (no separate PRD file). An agentic system that reads CI/CD failure logs, classifies them (flaky / real regression / infra issue), retrieves similar past failures via RAG, and recommends or takes action — exposed as both a CLI and an MCP server.

## Architectural decisions

Durable decisions that apply across all phases (resolved via discussion before drafting phases):

- **Language/runtime**: TypeScript end to end — orchestrator, MCP server, CLI, and demo repo. One codebase, one toolchain. No Python, no LangGraph/LangChain dependency.
- **Orchestration**: hand-rolled agent loop / state graph in TS (typed functions + explicit conditional edges), not a framework. The graph lives in the application layer.
- **Storage**: a single SQLite file holds failure records, embeddings, and observability/eval logs. No separate vector database.
- **Retrieval (RAG)**: embeddings stored as a JSON/BLOB column on the failure record table; similarity computed in-process via cosine similarity over records loaded into memory. This lives behind a `FailureRepository`/retrieval port, so swapping the internals for a `sqlite-vec` virtual table later (if data volume ever justifies it) does not change any caller.
- **GitHub integration**: a GitHub App registered under the personal account and installed only on the demo repo (not a PAT, not an org app). Auth via `@octokit/auth-app` (JWT signed with the app's private key → scoped installation token). Polling for completed runs initially; webhook delivery can be added later without changing the ingestion use case's interface.
- **Demo repo**: TypeScript + Vitest, GitHub Actions matrix build across 3–5 shards. Seeded from Phase 1 with all three failure categories via env-flag toggles: genuinely flaky tests (~10–20% failure rate), a deterministic test that can be intentionally broken on a branch, and a simulated infra failure (timeout/OOM).
- **Layering** (per standing architecture rules — domain has zero framework imports, dependencies point inward, composition root wires everything):
  - `src/domain/` — entities (`FailureRecord`, `TriageDecision`) and ports (`FailureRepository`, `EmbeddingProvider`, `GitHubClient`, `SimilaritySearch`)
  - `src/application/` — use cases: `ingestFailure`, `classifyFailure`, `retrieveSimilarFailures`, `triageFailure` (the orchestration graph), `performAction`
  - `src/infrastructure/` — `SqliteFailureRepository`, `GitHubAppClient`, an embeddings adapter, `InMemoryCosineSimilaritySearch`
  - `src/presentation/cli/` — CLI commands, a thin client of the application use cases
  - `src/presentation/mcp/` — MCP server + tool definitions, also a thin client of the same use cases
  - `demo-repo/` — separate top-level package (its own `package.json`, Vitest config, GH Actions workflow); it is CI *data source*, not part of the layered app
  - `eval/` — top-level folder for the labeled ground-truth dataset and scoring script; a project artifact, not application code
- **Key data models**:
  - `FailureRecord`: test name, error type, normalized stack trace, raw log reference, timestamp, shard, commit SHA, run id, category label (nullable until classified), confidence, reasoning, embedding — classification (Phase 2) is persisted directly on this record via `FailureRepository.saveClassification`, since the columns already exist on it; no separate table was needed for that alone
  - `TriageDecision`: introduced in Phase 4 once there's something beyond classification to track — similar failure ids referenced (Phase 3) and action taken (rerun / comment / flagged / none, Phase 4). Keyed by `failureRecordId`, not `runId`, since a single run can contain multiple independently-classified failures
  - `TestOutcome` (introduced Phase 3): test name, run id, passed (boolean), commit SHA, timestamp — recorded for every test in a run, not just failures. This is what makes a same-test pass/fail history query possible; `FailureRecord` alone (failures only) can't answer "did this test flip on the same code?"
  - `AgentRunLog` (observability): run id, tokens used, latency, tool calls made, final decision, timestamp

---

## Phase 1: Walking skeleton — real failure data, end to end, no intelligence yet

**Covers**: demo repo + seeded failure categories, GitHub App setup, ingestion, SQLite schema, raw CLI output.

### What to build

Seed the demo repo with a GH Actions matrix build (3–5 shards) containing all three failure categories from day one: a flaky test toggled by timing/race condition, a deterministic test that can be broken via a branch flag, and an env-flag-toggled simulated infra failure. Register a GitHub App under the personal account, install it only on this repo, and wire up `@octokit/auth-app` for installation tokens. Build a poller that finds a completed run, pulls its JUnit XML and logs, and writes one structured `FailureRecord` per failing test to SQLite (no classification, no embedding yet). A CLI command (`triage <run-id>`) prints the raw stored record(s) for that run.

This phase exists to isolate all the infrastructure risk (App registration/permissions, log/artifact retrieval, DB schema) from the LLM/prompt risk in later phases.

### Acceptance criteria

- [x] Demo repo's CI matrix produces real, observable flaky, regression-simulated, and infra-simulated failures on demand
- [x] GitHub App is installed on only the demo repo and can authenticate and pull run data via installation token
- [x] A failing run's JUnit XML + logs are parsed into one `FailureRecord` per failing test and persisted to SQLite
- [x] `triage <run-id>` prints the stored record(s) for a real run, end to end, with no manual DB inspection needed

---

## Phase 2: Classification against real data

**Covers**: Log Parser Agent, Classifier Agent, CLI classification output.

### What to build

Add a Log Parser step that extracts structured signal (error type, normalized stack trace) from the raw log already stored on the `FailureRecord`. Add a Classifier step that makes an LLM call to decide flaky / regression / infra with a confidence score, using only the parsed signal (no retrieval yet). Wire both into `triage <run-id>` so it now prints a real classification for any real ingested failure.

### Acceptance criteria

- [x] Parser produces a normalized error type + stack trace for each of the three seeded failure categories
- [x] Classifier returns a category and confidence score for a real ingested failure
- [x] `triage <run-id>` output includes the classification, not just the raw record
- [x] Classifications are persisted (`TriageDecision`) rather than only printed

---

## Phase 3: Grounded retrieval (RAG + real flakiness signal)

**Covers**: historical backfill (passes *and* failures), embeddings, cosine-similarity retrieval, same-test pass/fail history, Retrieval step ahead of the Classifier.

### What to build

> **Why this phase looks different from the original plan**: while validating Phase 2, we found the classifier was leaning on test names that spelled out their own category ("flaky network retry", "regression guard"). Stripping that wording helped, but surfaced the real issue underneath it — a *single* failure's error signature is genuinely insufficient to tell flaky from regression. Both look identical in isolation. The actual distinguishing signal is history: does this exact test flip between pass and fail across recent runs on the same code (flaky), or did it reliably pass until this commit and now reliably fails (regression)? That requires knowing about passing runs too, which Phases 1–2 never recorded.

Backfill a batch of historical runs. Critically, ingestion now records a lightweight `TestOutcome` (test name, run id, passed, commit SHA, timestamp) for **every** test in a run's JUnit report, not only the failing ones — this is the data a flakiness judgment actually depends on. Generate and store an embedding of each failure's error signature (error type + normalized stack trace, not the full raw log) as before. Implement two retrieval paths ahead of the Classifier:

- **Error-signature similarity** — top-k cosine-similarity lookup over embeddings, answering "have we seen an error like this before, and what was it?"
- **Same-test history** — this test's pass/fail sequence across its last N runs, answering "does this specific test flip on the same code?" — the legitimate flakiness signal, independent of wording

`triage <run-id>` output now includes both retrieval results alongside the grounded classification, and the classifier prompt is updated to reason from this test's own history rather than the error signature alone.

### Acceptance criteria

- [ ] Ingestion records a `TestOutcome` (pass or fail) for every test in a run, not only failing tests
- [ ] A backfilled batch of historical runs exists in SQLite with embeddings populated for failures and outcomes recorded for all tests
- [ ] `retrieveSimilarFailures` returns a ranked top-k list of similar past failures by error-signature embedding, callable standalone
- [ ] A same-test history lookup returns this test's pass/fail sequence across its last N runs, callable standalone
- [ ] The orchestration graph calls both retrieval paths before Classification, and the classifier's reasoning demonstrably uses same-test history (not wording) to distinguish flaky from regression
- [ ] `triage <run-id>` prints similar past failures, this test's recent pass/fail history, and the grounded classification

---

## Phase 4: Conditional action + policy gating

**Covers**: Action Agent, conditional edges, real GitHub side effects (rerun / comment / flag).

### What to build

Add the Action node and real conditional branching in the graph: flaky + high confidence → trigger a rerun via the GitHub App; regression → post a PR/commit comment with the analysis; uncertain (low confidence, any category) → flag for a human, no automated action. This is the first phase where the orchestrator behaves as a graph rather than a fixed pipeline, and the first phase with real write-side effects on GitHub.

### Acceptance criteria

- [ ] A seeded flaky failure at high confidence results in an actual triggered rerun on GitHub
- [ ] A seeded regression results in an actual posted comment containing the analysis
- [ ] A low-confidence classification results in no automated action, only a flagged/logged decision
- [ ] Action taken (or withheld) is recorded on the `TriageDecision`

---

## Phase 5: MCP server

**Covers**: MCP tool wrappers around existing use cases, Claude Code integration.

### What to build

Expose the same application-layer use cases already built (Phases 1–4) as MCP tools: `get_failure_context`, `classify_failure`, `get_similar_failures`, `rerun_job`, `mark_flaky`. This adds a new presentation-layer entry point alongside the CLI — no new domain or application logic. Connect the MCP server from Claude Code and confirm a natural-language query like "why did shard 3 fail on PR #12?" resolves against real ingested data.

### Acceptance criteria

- [ ] MCP server exposes all five tools and starts standalone
- [ ] Each tool call maps directly to an existing application use case (no duplicated logic between CLI and MCP presentation layers)
- [ ] Claude Code, connected as an MCP client, can answer a real "why did X fail" question grounded in actual stored data
- [ ] Action-taking tools (`rerun_job`, `mark_flaky`) respect the same policy gating as Phase 4, not a separate path

---

## Phase 6: Eval harness + observability

**Covers**: labeled ground-truth dataset, precision/recall scoring, run logging, dashboard.

### What to build

Curate a labeled set of ~30–50 historical failures (ground truth: flaky/regression/infra) drawn from data already ingested by this point. Build a scoring script that runs the classifier against this set and reports precision/recall per category, runnable repeatedly as prompts are tuned. Log every agent run (`AgentRunLog`: tokens, latency, tool calls, final decision) to SQLite, and surface it on a small local dashboard page.

### Acceptance criteria

- [ ] A labeled dataset of 30–50 real historical failures exists with ground-truth categories
- [ ] Scoring script reports precision/recall per category and can be re-run after prompt changes to show delta
- [ ] Every orchestrator run writes an `AgentRunLog` entry with tokens, latency, tool calls, and decision
- [ ] A local dashboard page displays recent runs and eval scores without querying SQLite by hand
