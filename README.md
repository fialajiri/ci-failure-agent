# CI Failure Triage Agent

An agentic system that reads CI/CD failure logs, classifies them (flaky / real regression / infra issue), retrieves similar past failures via RAG, and recommends or takes action — exposed as both a CLI and an MCP server.

See [`plans/ci-failure-triage-agent.md`](plans/ci-failure-triage-agent.md) for the phased implementation plan and architectural decisions.

This repo is the agent itself. It monitors a separate seeded demo repo's GitHub Actions runs (see `DEMO_REPO_OWNER`/`DEMO_REPO_NAME` in `.env`).

## Setup

```bash
npm install
cp .env.example .env   # fill in GitHub App credentials + demo repo
```

## Usage

```bash
npm run triage -- <run-id>
```
