/**
 * Model Router — maps AI functions to the best available model with fallback chains.
 */

import * as Sentry from "@sentry/nextjs";
import { MODEL_REGISTRY, type AIFunction, type ModelDefinition } from "./registry";
import { callProvider, type ModelCallOptions, type ModelCallResult } from "./call";
import { trackUsage } from "./tracker";

/**
 * Fallback chains per AI function. First available model wins.
 */
const ROUTING_TABLE: Record<AIFunction, string[]> = {
  compliance_primary: ["claude-sonnet-4", "gpt-4o", "claude-haiku-4.5"],
  compliance_validator: ["gpt-4o", "claude-haiku-4.5", "gpt-4o-mini"],
  design_primary: ["claude-sonnet-4", "gpt-4o"],
  cost_primary: ["claude-sonnet-4", "gpt-4o", "claude-haiku-4.5"],
  summary: ["claude-sonnet-4", "gpt-4o"],
  rd_classification: ["claude-haiku-4.5", "gpt-4o-mini"],
  embedding: ["text-embedding-3-small"],
  reranking: ["bge-reranker-v2-m3"],
  reconciliation: ["claude-sonnet-4", "gpt-4o"],
  training_content: ["claude-sonnet-4", "gpt-4o", "claude-haiku-4.5"],
  plan_vision: ["claude-sonnet-4", "gpt-4o"],
  // Page classification (which sheet is the floor plan etc.) — Haiku-tier,
  // falls back to gpt-4o-mini. Separate from plan_vision so the cheap classifier
  // doesn't fall back onto the premium Sonnet/gpt-4o vision tier.
  plan_page_classify: ["claude-haiku-4.5", "gpt-4o-mini"],
  // "Is this even a building plan?" — a text-only, one-shot check on whatever
  // was already extracted (no extra vision call). Same cheap tier as
  // plan_page_classify and for the same reason: this runs on every upload.
  plan_content_classify: ["claude-haiku-4.5", "gpt-4o-mini"],
  cert_metadata: ["claude-haiku-4.5", "claude-sonnet-4", "gpt-4o-mini"],
  assistant: ["claude-haiku-4.5", "gpt-4o-mini", "claude-sonnet-4"],
  // Marketplace instant-estimate query parser — classification only, never
  // pricing. Cheapest tier; the price is computed deterministically in code.
  marketplace_parse: ["claude-haiku-4.5", "gpt-4o-mini"],
};

/**
 * Resolve the best available model for a given AI function.
 */
export function route(fn: AIFunction): ModelDefinition {
  const chain = ROUTING_TABLE[fn];
  if (!chain || chain.length === 0) {
    throw new Error(`No routing chain configured for function: ${fn}`);
  }

  for (const modelId of chain) {
    const model = MODEL_REGISTRY[modelId];
    if (model?.isAvailable) return model;
  }

  throw new Error(
    `No available model for function: ${fn}. Tried: ${chain.join(", ")}`
  );
}

/**
 * Call an AI model with automatic fallback on provider failure.
 * Logs usage to ai_usage_log.
 *
 * Wrapped in a `gen_ai.invoke_agent` span so Sentry groups the routing
 * decision (which model answered, whether it was a fallback) as the parent
 * of the `gen_ai.chat` span the Anthropic/OpenAI SDK instrumentation already
 * creates automatically inside `callProvider` — deliberately NOT a second
 * manual chat span, which would double-count tokens/cost against the one the
 * SDK integration already produces. `setConversationId` groups every model
 * call belonging to one check/run (Comply, Build, Quote) under one
 * Conversation in Sentry. Prompt/response content is never attached to
 * either span — the project's existing `sendDefaultPii: false` (see
 * `sentry.server.config.ts`) already keeps the Anthropic/OpenAI
 * integrations' `recordInputs`/`recordOutputs` off by default, matching the
 * REGULATED no-PII posture for user-uploaded plan content.
 */
export async function callModel(
  fn: AIFunction,
  options: ModelCallOptions & {
    orgId?: string;
    checkId?: string;
  }
): Promise<ModelCallResult> {
  const chain = ROUTING_TABLE[fn];

  Sentry.setConversationId(options.checkId ?? null);

  return Sentry.startSpan(
    {
      op: "gen_ai.invoke_agent",
      name: `invoke_agent ${fn}`,
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": fn,
      },
    },
    async (agentSpan) => callModelAttempts(fn, chain, options, agentSpan)
  );
}

async function callModelAttempts(
  fn: AIFunction,
  chain: string[],
  options: ModelCallOptions & { orgId?: string; checkId?: string },
  agentSpan: Sentry.Span
): Promise<ModelCallResult> {
  let lastError: Error | null = null;

  for (let i = 0; i < chain.length; i++) {
    const model = MODEL_REGISTRY[chain[i]];
    if (!model?.isAvailable) continue;

    const isFallback = i > 0;
    const startTime = Date.now();

    try {
      const result = await callProvider(model, options);
      const latencyMs = Date.now() - startTime;

      agentSpan.setAttributes({
        "gen_ai.response.model": model.modelId,
        "mmc.was_fallback": isFallback,
      });

      if (result.usage.cacheCreationTokens || result.usage.cacheReadTokens) {
        console.log(
          `[Router] ${fn} (${model.id}) cache tokens: ` +
            `write=${result.usage.cacheCreationTokens ?? 0} ` +
            `read=${result.usage.cacheReadTokens ?? 0}`
        );
      }

      // Track usage (non-blocking)
      trackUsage({
        orgId: options.orgId,
        checkId: options.checkId,
        aiFunction: fn,
        modelId: model.id,
        provider: model.provider,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        cacheCreationTokens: result.usage.cacheCreationTokens,
        cacheReadTokens: result.usage.cacheReadTokens,
        estimatedCostUsd: estimateCost(model, result.usage.inputTokens, result.usage.outputTokens),
        latencyMs,
        wasFallback: isFallback,
      }).catch((e) => console.error("[Tracker] Failed to log usage:", e));

      return result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(
        `[Router] ${model.id} failed for ${fn}: ${lastError.message}. ` +
          (i < chain.length - 1 ? `Trying fallback...` : `No more fallbacks.`)
      );

      // Track the failure
      trackUsage({
        orgId: options.orgId,
        checkId: options.checkId,
        aiFunction: fn,
        modelId: model.id,
        provider: model.provider,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        latencyMs: Date.now() - startTime,
        wasFallback: isFallback,
        errorMessage: lastError.message,
      }).catch(() => {});
    }
  }

  const finalError = lastError ?? new Error(`All models failed for function: ${fn}`);
  agentSpan.setStatus({ code: 2, message: "internal_error" });
  agentSpan.setAttribute("error.type", finalError.name);
  throw finalError;
}

function estimateCost(
  model: ModelDefinition,
  inputTokens: number,
  outputTokens: number
): number {
  return (
    (inputTokens / 1_000_000) * model.costPer1MInput +
    (outputTokens / 1_000_000) * model.costPer1MOutput
  );
}
