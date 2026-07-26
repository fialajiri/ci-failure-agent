import Anthropic from "@anthropic-ai/sdk";
import type { Classifier } from "../../domain/ports/Classifier.js";
import type { Classification, FailureCategory } from "../../domain/entities/FailureRecord.js";
import type { NormalizedFailureSignal } from "../../domain/services/normalizeFailureSignal.js";

const CLASSIFY_TOOL: Anthropic.Tool = {
  name: "classify_failure",
  description:
    "Classify a CI test failure as flaky, regression, or infra, with a confidence score and brief reasoning.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      category: {
        type: "string",
        enum: ["flaky", "regression", "infra"],
        description:
          "flaky: intermittent failure unrelated to a specific code change (timing/race conditions). regression: deterministic failure caused by a real code change. infra: failure caused by external/environment issues (timeouts, network, OOM) unrelated to test logic.",
      },
      confidence: {
        type: "number",
        description: "Confidence in this classification, from 0.0 (guessing) to 1.0 (certain).",
      },
      reasoning: {
        type: "string",
        description: "One or two sentence explanation for the classification.",
      },
    },
    required: ["category", "confidence", "reasoning"],
    additionalProperties: false,
  },
} as Anthropic.Tool;

const SYSTEM_PROMPT = `You are a CI failure triage classifier. Given a test name, error type, and normalized stack trace from a failing CI test, classify it as exactly one of:
- flaky: intermittent, timing/race-condition based, not caused by a specific code change
- regression: a deterministic failure caused by a real code change
- infra: caused by external/environment issues (network timeout, OOM, service unavailability) unrelated to test logic

Call the classify_failure tool with your classification.`;

export type AnthropicClassifierConfig = {
  apiKey?: string;
  model?: string;
};

export class AnthropicClassifier implements Classifier {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(config: AnthropicClassifierConfig = {}) {
    this.client = config.apiKey ? new Anthropic({ apiKey: config.apiKey }) : new Anthropic();
    this.model = config.model ?? "claude-haiku-4-5";
  }

  async classify(signal: NormalizedFailureSignal): Promise<Classification> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 512,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            `Test name: ${signal.testName}`,
            `Error type: ${signal.errorType}`,
            `Normalized stack trace:\n${signal.normalizedStackTrace}`,
          ].join("\n"),
        },
      ],
      tools: [CLASSIFY_TOOL],
      tool_choice: { type: "tool", name: "classify_failure" },
    });

    const toolUseBlock = response.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
    );

    if (!toolUseBlock) {
      throw new Error("Classifier response did not include a tool_use block");
    }

    const input = toolUseBlock.input as {
      category: FailureCategory;
      confidence: number;
      reasoning: string;
    };

    return {
      category: input.category,
      confidence: input.confidence,
      reasoning: input.reasoning,
    };
  }
}
