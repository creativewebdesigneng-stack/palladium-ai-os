import { afterEach, describe, expect, it, vi } from "vitest";

const baseGateway = vi.hoisted(() => ({ runChat: vi.fn(), streamChat: vi.fn() }));

vi.mock("../model-gateway.base", async () => {
  const actual =
    await vi.importActual<typeof import("../model-gateway.base")>("../model-gateway.base");
  return { ...actual, runChat: baseGateway.runChat, streamChat: baseGateway.streamChat };
});

vi.mock("@/lib/ai/web-access.server", () => ({ searchPublicWeb: vi.fn() }));

import { runChat, streamChat } from "../model-gateway.server";
import { ProviderError } from "../model-gateway.base";
import type { RunArgs, StreamEvent } from "../model-gateway.base";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  vi.unstubAllGlobals();
  baseGateway.runChat.mockReset();
  baseGateway.streamChat.mockReset();
});

describe("native lane routing through the model gateway", () => {
  it("sends the Qwen3 identity to the local runtime before any configured provider", async () => {
    process.env["BLACKSTAR_NATIVE_PRIMARY"] = "true";
    process.env["OPENAI_COMPATIBLE_BASE_URL"] = "http://127.0.0.1:11434/v1";
    process.env["BLACKSTAR_NATIVE_MODEL"] = "qwen3:8b-q4_K_M";
    process.env["OPENAI_API_KEY"] = "synthetic-openai";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [{ id: "qwen3:8b-q4_K_M" }] }), { status: 200 }),
      ),
    );
    baseGateway.runChat.mockResolvedValue({
      text: "local answer",
      toolCalls: [],
      usage: { input: 5, output: 6 },
      provider: "compatible",
      model: "qwen3:8b-q4_K_M",
    });
    const result = await runChat({
      provider: "compatible",
      model: "qwen3:8b-q4_K_M",
      messages: [{ role: "user", content: "Say ready" }],
      maxTokens: 4000,
    });
    expect(result.model).toBe("qwen3:8b-q4_K_M");
    expect(baseGateway.runChat).toHaveBeenCalledTimes(1);
    const call = baseGateway.runChat.mock.calls[0]?.[0];
    expect(call.provider).toBe("compatible");
    expect(call.maxTokens).toBe(512);
    expect(call.messages.at(-1).content).toContain("/no_think");
    expect(call.messages[0].content).toContain("qwen3:8b-q4_K_M");
  });
  it("routes Qwen streaming through the native readiness lane before exposing output", async () => {
    process.env["BLACKSTAR_NATIVE_PRIMARY"] = "true";
    process.env["OPENAI_COMPATIBLE_BASE_URL"] = "http://127.0.0.1:11434/v1";
    process.env["BLACKSTAR_NATIVE_MODEL"] = "qwen3:8b-q4_K_M";
    process.env["OPENAI_API_KEY"] = "synthetic-openai";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [{ id: "qwen3:8b-q4_K_M" }] }), { status: 200 }),
      ),
    );
    baseGateway.streamChat.mockImplementation(async function* (call: RunArgs) {
      yield { type: "text", delta: "local answer" };
      yield {
        type: "done",
        result: {
          text: "local answer",
          toolCalls: [],
          usage: { input: 5, output: 6 },
          provider: call.provider,
          model: call.model,
        },
      };
    });
    const events: StreamEvent[] = [];
    for await (const event of streamChat({
      provider: "compatible",
      model: "qwen3:8b-q4_K_M",
      messages: [{ role: "user", content: "Say ready" }],
      maxTokens: 4000,
    })) {
      events.push(event);
    }
    expect(baseGateway.streamChat).toHaveBeenCalledTimes(1);
    const call = baseGateway.streamChat.mock.calls[0]?.[0];
    expect(call.provider).toBe("compatible");
    expect(call.model).toBe("qwen3:8b-q4_K_M");
    expect(call.maxTokens).toBe(512);
    expect(call.messages.at(-1).content).toContain("/no_think");
    expect(events.map((event) => event.type)).toEqual(["text", "done"]);
    const finalEvent = events.at(-1);
    if (!finalEvent || finalEvent.type !== "done") throw new Error("Expected a completed stream event");
    expect(finalEvent.result.provider).toBe("compatible");
    expect(finalEvent.result.model).toBe("qwen3:8b-q4_K_M");
    expect(baseGateway.runChat).not.toHaveBeenCalled();
  });
  it("does not fall back outside the caller's allowed providers during native streaming", async () => {
    process.env["BLACKSTAR_NATIVE_PRIMARY"] = "true";
    process.env["OPENAI_COMPATIBLE_BASE_URL"] = "http://127.0.0.1:11434/v1";
    process.env["BLACKSTAR_NATIVE_MODEL"] = "qwen3:8b-q4_K_M";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [{ id: "qwen3:8b-q4_K_M" }] }), { status: 200 }),
      ),
    );
    baseGateway.streamChat.mockImplementation(async function* () {
      throw new ProviderError("local stream unavailable", 503, true);
    });
    const collect = async () => {
      for await (const _event of streamChat({
        provider: "compatible",
        model: "qwen3:8b-q4_K_M",
        messages: [{ role: "user", content: "Say ready" }],
        allowedProviders: ["compatible"],
      })) {
        // No event should escape before a completed provider result exists.
      }
    };
    await expect(collect()).rejects.toThrow("local stream unavailable");
    expect(baseGateway.streamChat).toHaveBeenCalledTimes(1);
    expect(baseGateway.runChat).not.toHaveBeenCalled();
  });

  it("never falls back after native streaming cancellation", async () => {
    process.env["BLACKSTAR_NATIVE_PRIMARY"] = "true";
    process.env["OPENAI_COMPATIBLE_BASE_URL"] = "http://127.0.0.1:11434/v1";
    process.env["BLACKSTAR_NATIVE_MODEL"] = "qwen3:8b-q4_K_M";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [{ id: "qwen3:8b-q4_K_M" }] }), { status: 200 }),
      ),
    );
    baseGateway.streamChat.mockImplementation(async function* () {
      throw new ProviderError("Run cancelled.", 499, false);
    });
    const collect = async () => {
      for await (const _event of streamChat({
        provider: "compatible",
        model: "qwen3:8b-q4_K_M",
        messages: [{ role: "user", content: "Say ready" }],
      })) {
        // Cancellation must terminate before publishing any output.
      }
    };
    await expect(collect()).rejects.toThrow("Run cancelled.");
    expect(baseGateway.streamChat).toHaveBeenCalledTimes(1);
    expect(baseGateway.runChat).not.toHaveBeenCalled();
  });


});
