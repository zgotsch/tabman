import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { resolveClaudeApiKey } from "@tabman/shared";
import type { Plan } from "@tabman/shared";
import { PlanSchema } from "./planSchema";

export type ClaudePlanInput = {
  systemPrompt: string;
  userPrompt: string;
  snapshot: unknown;
  model: string;
};

const STRUCTURED_OUTPUT_BETA = "structured-outputs-2025-11-13";

export async function fetchPlanFromClaude({
  systemPrompt,
  userPrompt,
  snapshot,
  model
}: ClaudePlanInput): Promise<Plan> {
  const apiKey = resolveClaudeApiKey(process.env);
  if (!apiKey) {
    const error = new Error("Claude API key is required");
    (error as Error & { code?: string }).code = "CLAUDE_UNAVAILABLE";
    throw error;
  }

  const client = new Anthropic({ apiKey });
  const content =
    "Return a plan that matches the schema exactly.\n" +
    "Snapshot format:\n" +
    "- tabs: { id, w, g, u, t, a, p } where g is group id or null, u is full URL, t is full title\n" +
    "- windows: { id, focused }\n" +
    "- groups: { id, w, title, color, collapsed }\n" +
    "Snapshot:\n" +
    JSON.stringify(snapshot) +
    "\n\nUser request:\n" +
    userPrompt;

  const response = await client.beta.messages.create({
    model,
    max_tokens: 16384,
    system: systemPrompt,
    betas: [STRUCTURED_OUTPUT_BETA],
    messages: [{ role: "user", content }],
    output_format: betaZodOutputFormat(PlanSchema)
  });

  if (response.stop_reason === "refusal") {
    throw new Error("Claude refused to provide a plan");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Claude response truncated (max_tokens)");
  }

  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!text) {
    throw new Error("Claude response missing text content");
  }

  try {
    const parsed = JSON.parse(text);
    return PlanSchema.parse(parsed) as Plan;
  } catch (error) {
    throw new Error(
      `Failed to parse structured output: ${error instanceof Error ? error.message : String(error)}. Full response: ${text}`
    );
  }
}
