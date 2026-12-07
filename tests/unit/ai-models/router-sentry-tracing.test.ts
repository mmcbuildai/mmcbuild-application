import { describe, expect, it, vi, beforeEach } from "vitest";

// `callModel` wraps every call in a `gen_ai.invoke_agent` Sentry span and sets
// a conversation id, so Sentry's AI dashboards group routing + fallback
// decisions without duplicating the `gen_ai.chat` span the Anthropic/OpenAI
// SDK integrations already create inside `callProvider`. These tests mock
// Sentry + the provider dispatcher to assert that wiring without touching a
// real model or a real Sentry transport.

const { startSpanMock, setConversationIdMock, fakeSpan, callProviderMock } = vi.hoisted(() => {
  const fakeSpan = {
    setAttributes: vi.fn(),
    setAttribute: vi.fn(),
    setStatus: vi.fn(),
  };
  return {
    fakeSpan,
    startSpanMock: vi.fn(
      async (
        _opts: unknown,
        callback: (span: typeof fakeSpan) => unknown
      ) => callback(fakeSpan)
    ),
    setConversationIdMock: vi.fn(),
    callProviderMock: vi.fn(),
  };
});

vi.mock("@sentry/nextjs", () => ({
  startSpan: startSpanMock,
  setConversationId: setConversationIdMock,
}));

vi.mock("../../../src/lib/ai/models/tracker", () => ({
  trackUsage: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../src/lib/ai/models/call", () => ({
  callProvider: callProviderMock,
}));

import { callModel } from "@/lib/ai/models/router";

describe("callModel Sentry agent tracing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fakeSpan.setAttributes.mockClear();
    fakeSpan.setAttribute.mockClear();
    fakeSpan.setStatus.mockClear();
  });

  it("wraps the call in a gen_ai.invoke_agent span named after the AIFunction", async () => {
    callProviderMock.mockResolvedValueOnce({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    });

    await callModel("assistant", { checkId: "check-1", orgId: "org-1" });

    expect(startSpanMock).toHaveBeenCalledTimes(1);
    const [spanOptions] = startSpanMock.mock.calls[0];
    expect(spanOptions).toMatchObject({
      op: "gen_ai.invoke_agent",
      name: "invoke_agent assistant",
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": "assistant",
      },
    });
  });

  it("sets the conversation id from checkId before the span starts, and clears it when absent", async () => {
    callProviderMock.mockResolvedValueOnce({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    await callModel("assistant", { checkId: "check-42" });
    expect(setConversationIdMock).toHaveBeenCalledWith("check-42");

    callProviderMock.mockResolvedValueOnce({
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    await callModel("assistant", {});
    expect(setConversationIdMock).toHaveBeenCalledWith(null);
  });

  it("never attaches prompt/response text as a span attribute (REGULATED no-PII posture)", async () => {
    callProviderMock.mockResolvedValueOnce({
      text: "the user's confidential floor plan says...",
      usage: { inputTokens: 10, outputTokens: 5 },
    });

    await callModel("assistant", {
      checkId: "check-1",
      messages: [{ role: "user", content: "secret plan content" }],
    });

    const allAttributeCalls = [
      ...fakeSpan.setAttributes.mock.calls,
      ...fakeSpan.setAttribute.mock.calls,
    ]
      .map((args) => JSON.stringify(args))
      .join("\n");
    expect(allAttributeCalls).not.toContain("secret plan content");
    expect(allAttributeCalls).not.toContain("confidential floor plan");
  });

  it("on success, records the response model and fallback flag on the agent span, and returns the result unchanged", async () => {
    const result = {
      text: "ok",
      usage: { inputTokens: 10, outputTokens: 5 },
    };
    callProviderMock.mockResolvedValueOnce(result);

    const returned = await callModel("assistant", { checkId: "check-1" });

    expect(returned).toBe(result);
    expect(fakeSpan.setAttributes).toHaveBeenCalledWith(
      expect.objectContaining({ "mmc.was_fallback": false })
    );
  });

  it("marks the fallback flag true when the first model in the chain fails over to the next", async () => {
    callProviderMock
      .mockRejectedValueOnce(new Error("primary model unavailable"))
      .mockResolvedValueOnce({
        text: "ok",
        usage: { inputTokens: 10, outputTokens: 5 },
      });

    await callModel("assistant", { checkId: "check-1" });

    expect(callProviderMock).toHaveBeenCalledTimes(2);
    expect(fakeSpan.setAttributes).toHaveBeenCalledWith(
      expect.objectContaining({ "mmc.was_fallback": true })
    );
  });

  it("on total failure (every model in the chain throws), marks the span errored and rethrows the real error", async () => {
    callProviderMock.mockRejectedValue(new Error("all providers down"));

    await expect(callModel("assistant", { checkId: "check-1" })).rejects.toThrow(
      "all providers down"
    );

    expect(fakeSpan.setStatus).toHaveBeenCalledWith({
      code: 2,
      message: "internal_error",
    });
    expect(fakeSpan.setAttribute).toHaveBeenCalledWith("error.type", "Error");
  });
});
