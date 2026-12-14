import { searchPublicWeb } from "@/lib/ai/web-access.server";
import { runGeminiNative, streamGeminiNative } from "./gemini-provider.server";
import * as base from "./model-gateway.base";
import type { ChatMessage, ChatResult, Provider, ProviderAccess, RunArgs, StreamEvent } from "./model-gateway.base";
import { blackstarAstraContextCompactionOptions } from "./blackstar-astra-context-policy";
import { compactRunContextInPlace } from "./run-context-journal.server";
import { nvidiaNimConfigured, nvidiaNimFallbackEnabled } from './nvidia-dell-infrastructure.server'
import { executeAstraNativeLane, shouldUseAstraNativeLane } from './blackstar-astra-native-lane.server';

export * from "./model-gateway.base";

type ActiveProvider = { provider: Provider; model: string };

const GROQ_MODEL_FALLBACK = "openai/gpt-oss-20b";
const OPENAI_MODEL_FALLBACK = "gpt-4.1-mini";
const GEMINI_MODEL_FALLBACK = "gemini-3.6-flash";
const ASTRA_GROQ_BOOTSTRAP_MODEL = "qwen/qwen3.8-27b";
const RATE_LIMIT_COOLDOWN_MS = 60_000;

/** The low-level base keeps provider compatibility details; the server gateway
 * owns production model policy. 3.6 Flash is the Gemini model proven healthy
 * in this deployment and is also used to migrate the former 3.7 default. */
export function resolveModel(provider: Provider, model?: string | null, access?: ProviderAccess | null): string {
  const requested = (model ?? "").trim();
  if (provider === "gemini" && (!requested || requested === "gemini-3.7-flash")) {
    return GEMINI_MODEL_FALLBACK;
  }
  return base.resolveModel(provider, model, access);
}

const activeProviderByConversation = new WeakMap<ChatMessage[], ActiveProvider>();
const providerCooldownUntil = new Map<Provider, number>();

function providerConfigured(provider: Provider): boolean {
  if (provider === "gemini") return Boolean(process.env["GEMINI_API_KEY"]);
  if (provider === "groq") return Boolean(process.env["GROQ_API_KEY"]);
  if (provider === "nvidia") return nvidiaNimConfigured();
  if (provider === "openai") return Boolean(process.env["OPENAI_API_KEY"]);
  if (provider === "anthropic") return Boolean(process.env["ANTHROPIC_API_KEY"]);
  if (provider === "deepseek") return Boolean(process.env["DEEPSEEK_API_KEY"]);
  if (provider === "lovable") return Boolean(process.env["LOVABLE_API_KEY"]);
  return Boolean(process.env["OPENAI_COMPATIBLE_BASE_URL"]);
}

function providerCoolingDown(provider: Provider): boolean {
  const until = providerCooldownUntil.get(provider) ?? 0;
  if (until <= Date.now()) {
    providerCooldownUntil.delete(provider);
    return false;
  }
  return true;
}

function markRateLimited(provider: Provider) {
  if (process.env["NODE_ENV"] === "test") return;
  providerCooldownUntil.set(provider, Date.now() + RATE_LIMIT_COOLDOWN_MS);
}

function fallbackOrder(primary: Provider): Provider[] {
  const all: Provider[] = [primary, "gemini", "groq", "deepseek", "openai", "lovable", "anthropic", "nvidia", "compatible"];
  const configured = all.filter(
    (provider, index) => all.indexOf(provider) === index &&
      // Do not incur metered NVIDIA calls merely because the server has a key.
      // Direct NVIDIA selection always works; automatic failover is opt-in.
      (provider !== 'nvidia' || provider === primary || nvidiaNimFallbackEnabled()) &&
      (provider === primary || providerConfigured(provider)),
  );
  if (!providerCoolingDown(primary)) return configured;
  return [...configured.filter((provider) => provider !== primary), primary];
}

function modelCandidates(provider: Provider, model: string, access?: ProviderAccess | null): string[] {
  const candidates = [resolveModel(provider, model, access)];
  if (provider === "gemini" && !candidates.includes(GEMINI_MODEL_FALLBACK)) candidates.push(GEMINI_MODEL_FALLBACK);
  if (provider === "groq" && model !== GROQ_MODEL_FALLBACK) candidates.push(GROQ_MODEL_FALLBACK);
  if (provider === "openai" && model !== OPENAI_MODEL_FALLBACK) candidates.push(OPENAI_MODEL_FALLBACK);
  return candidates;
}

export function isAstraGroqBootstrapRequest(provider: Provider, model?: string | null): boolean {
  return provider === "compatible"
    && !process.env["OPENAI_COMPATIBLE_BASE_URL"]?.trim()
    && Boolean(process.env["GROQ_API_KEY"]?.trim())
    && (model ?? "").trim() === ASTRA_GROQ_BOOTSTRAP_MODEL;
}

async function runAstraGroqBootstrap(callArgs: RunArgs): Promise<ChatResult> {
  const result = await base.runChat({ ...callArgs, provider: "groq" });
  return { ...result, provider: "compatible", model: callArgs.model };
}

function latestUserQuery(messages: ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user" && message.content.trim()) return message.content.trim().slice(0, 300);
  }
  return "";
}

function requestedResultLimit(query: string, available: number): number {
  const numeric = /\b([1-8])\b/.exec(query)?.[1];
  if (numeric) return Math.min(Number(numeric), available);
  const words: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
  };
  const word = /\b(one|two|three|four|five|six|seven|eight)\b/i.exec(query)?.[1]?.toLowerCase();
  return Math.min(word ? words[word] ?? 5 : 5, available);
}

function liveSearchOnlyResult(
  query: string,
  search: Awaited<ReturnType<typeof searchPublicWeb>>,
  provider: Provider,
): ChatResult {
  const limit = requestedResultLimit(query, search.results.length);
  const items = search.results.slice(0, limit).map((item, index) => {
    const snippet = item.snippet?.trim();
    return `${index + 1}. [${item.title}](${item.url})${snippet ? `\n   ${snippet}` : ""}`;
  });
  return {
    text:
      `### Live discovery results\n\n` +
      `The AI model provider is temporarily unavailable, so Blackstar completed this read-only request directly from live web-search evidence. ` +
      `These are search results to compare, not a booking or purchase.\n\n${items.join("\n\n")}`,
    toolCalls: [],
    usage: { input: 0, output: 0 },
    provider,
    model: "live-search-evidence",
  };
}

async function tryProviderModels(args: RunArgs, provider: Provider, model: string) {
  let lastError: unknown;
  const providerAccess = args.providerAccess?.provider === provider ? args.providerAccess : null;
  for (const candidate of modelCandidates(provider, model, providerAccess)) {
    try {
      const callArgs = { ...args, provider, model: candidate, providerAccess };
      if (isAstraGroqBootstrapRequest(provider, candidate)) return await runAstraGroqBootstrap(callArgs);
      return provider === "gemini" ? await runGeminiNative(callArgs) : await base.runChat(callArgs);
    } catch (error) {
      if (error instanceof base.ProviderError && error.status === 499) throw error;
      lastError = error;
      if (error instanceof base.ProviderError && error.status === 429) markRateLimited(provider);
      const canTryAnotherModel =
        error instanceof base.ProviderError &&
        ((error.retryable &&
          (error.status >= 500 ||
            (provider === "openai" && error.status === 429) ||
            (provider === "gemini" && error.status === 429))) ||
          (provider === "gemini" && error.status === 404));
      if (!canTryAnotherModel) break;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new base.ProviderError("Model call failed.", 500, false);
}

/**
 * Collects a provider stream internally so native-first recovery can happen
 * before any event escapes to the caller. The public stream emits the completed
 * result only after provider identity and fallback have been finalized.
 */
async function tryProviderStreamBuffered(args: RunArgs, provider: Provider, model: string): Promise<ChatResult> {
  let lastError: unknown;
  const providerAccess = args.providerAccess?.provider === provider ? args.providerAccess : null;
  for (const candidate of modelCandidates(provider, model, providerAccess)) {
    const bootstrap = isAstraGroqBootstrapRequest(provider, candidate);
    const transportProvider = bootstrap ? "groq" : provider;
    const callArgs = { ...args, provider: transportProvider, model: candidate, providerAccess };
    try {
      const events = provider === "gemini"
        ? streamGeminiNative(callArgs)
        : base.streamChat(callArgs);
      let result: ChatResult | null = null;
      for await (const event of events) {
        if (event.type === "done") result = event.result;
      }
      if (!result) {
        throw new base.ProviderError("The model provider returned an incomplete stream.", 502, true);
      }
      return bootstrap
        ? { ...result, provider: "compatible", model: candidate }
        : result;
    } catch (error) {
      if (args.signal?.aborted || (error instanceof base.ProviderError && error.status === 499)) {
        throw new base.ProviderError("Run cancelled.", 499, false);
      }
      if (error instanceof base.ProviderError && error.status === 429) markRateLimited(provider);
      lastError = error;
      const canTryAnotherModel =
        error instanceof base.ProviderError &&
        ((error.retryable &&
          (error.status >= 500 ||
            (provider === "openai" && error.status === 429) ||
            (provider === "gemini" && error.status === 429))) ||
          (provider === "gemini" && error.status === 404));
      if (!canTryAnotherModel) break;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new base.ProviderError("Model stream failed.", 500, false);
}

async function rescueAuthorizedWebSearch(args: RunArgs, primaryProvider: Provider, primaryModel: string) {
  if (!args.tools?.some((tool) => tool.name === "web_search")) return null;
  const query = latestUserQuery(args.messages);
  if (!query) return null;

  let search: Awaited<ReturnType<typeof searchPublicWeb>>;
  try {
    search = await searchPublicWeb(query, 8, args.signal);
  } catch {
    return null;
  }
  if (!search.results.length) return null;

  const evidence = search.results
    .map((item, index) => `${index + 1}. ${item.title}\n${item.url}\n${item.snippet ?? ""}`)
    .join("\n\n")
    .slice(0, 12000);
  const messages: ChatMessage[] = [
    ...args.messages,
    {
      role: "system",
      content:
        `A server-authorised live web search was completed for the operator's request. Use the sources below as evidence. ` +
        `Do not invent prices, availability, ratings, addresses or facts that are not supported by these results. ` +
        `If the results are insufficient, say what could not be verified.\n\n${evidence}`,
    },
  ];

  for (const provider of fallbackOrder(primaryProvider).filter(p => !args.allowedProviders || args.allowedProviders.includes(p))) {
    const model = provider === primaryProvider ? primaryModel : resolveModel(provider, null);
    try {
      const result = await tryProviderModels({ ...args, messages, tools: [] }, provider, model);
      activeProviderByConversation.set(args.messages, {
        provider: result.provider,
        model: result.model,
      });
      return result;
    } catch (error) {
      if (error instanceof base.ProviderError && error.status === 499) throw error;
    }
  }

  return liveSearchOnlyResult(query, search, primaryProvider);
}

/**
 * Exact provider/model execution for evaluation and certification paths that
 * need reproducible transport identity. This deliberately keeps transport-level
 * retries from the low-level provider client, but does not use alternate models,
 * cross-provider failover, remembered providers, or web-search rescue.
 */
export async function runChatPinned(args: RunArgs): Promise<ChatResult> {
  compactRunContextInPlace(
    args.messages,
    blackstarAstraContextCompactionOptions(args.provider, args.model),
  );
  const model = resolveModel(args.provider, args.model, args.providerAccess);
  const callArgs = { ...args, model };
  if (isAstraGroqBootstrapRequest(args.provider, model)) {
    return runAstraGroqBootstrap(callArgs);
  }
  return args.provider === "gemini"
    ? runGeminiNative(callArgs)
    : base.runChat(callArgs);
}

/** Non-streaming model calls get bounded cross-provider failover. */
export async function runChat(args: RunArgs): Promise<ChatResult> {
  compactRunContextInPlace(
    args.messages,
    blackstarAstraContextCompactionOptions(args.provider, args.model),
  );
  if (shouldUseAstraNativeLane(args)) {
    const result = await executeAstraNativeLane({
      ...args,
      invoke: (call) => tryProviderModels(call, call.provider, call.model),
      fallbackProviders: fallbackOrder(args.provider).filter((provider) => provider !== 'compatible'),
    });
    activeProviderByConversation.set(args.messages, {
      provider: result.provider,
      model: result.model,
    });
    return result;
  }
  const cached = activeProviderByConversation.get(args.messages);
  const remembered = cached && (!args.allowedProviders || args.allowedProviders.includes(cached.provider)) ? cached : undefined;
  const primaryProvider = remembered?.provider ?? args.provider;
  const primaryModel = remembered?.model ?? resolveModel(primaryProvider, args.model, args.providerAccess);
  let lastError: unknown;

  for (const provider of fallbackOrder(primaryProvider).filter(p => !args.allowedProviders || args.allowedProviders.includes(p))) {
    const model = provider === primaryProvider ? primaryModel : resolveModel(provider, null);
    try {
      const result = await tryProviderModels(args, provider, model);
      activeProviderByConversation.set(args.messages, {
        provider: result.provider,
        model: result.model,
      });
      return result;
    } catch (error) {
      if (error instanceof base.ProviderError && error.status === 499) throw error;
      if (error instanceof base.ProviderError && error.status === 429) markRateLimited(provider);
      lastError = error;
    }
  }

  const rescued = await rescueAuthorizedWebSearch(args, primaryProvider, primaryModel);
  if (rescued) return rescued;

  throw lastError instanceof Error
    ? lastError
    : new base.ProviderError("No configured AI provider could complete the request.", 503, false);
}

/** Streaming shares the same bounded context policy. Gemini uses its native
 * transport and emits the same runtime event contract. */
export async function* streamChat(args: RunArgs): AsyncGenerator<StreamEvent> {
  compactRunContextInPlace(
    args.messages,
    blackstarAstraContextCompactionOptions(args.provider, args.model),
  );
  if (shouldUseAstraNativeLane(args)) {
    const result = await executeAstraNativeLane({
      ...args,
      invoke: (call) => tryProviderStreamBuffered(call, call.provider, call.model),
      fallbackProviders: fallbackOrder(args.provider).filter((provider) => provider !== "compatible"),
    });
    activeProviderByConversation.set(args.messages, {
      provider: result.provider,
      model: result.model,
    });
    if (result.text) yield { type: "text", delta: result.text };
    if (result.toolCalls.length) yield { type: "tool_calls", toolCalls: result.toolCalls };
    yield { type: "done", result };
    return;
  }
  if (args.provider === "gemini") {
    const candidates = modelCandidates("gemini", args.model);
    for (const [index, model] of candidates.entries()) {
      let emitted = false;
      try {
        for await (const event of streamGeminiNative({ ...args, model })) {
          emitted = true;
          yield event;
        }
        return;
      } catch (error) {
        // Recover an unavailable model only before any output or tool call.
        // Never retry auth, quota, cancellation or a partially emitted run here.
        if (emitted || args.signal?.aborted || !(error instanceof base.ProviderError) || error.status !== 404
          || index === candidates.length - 1) throw error;
      }
    }
    return;
  }
  if (isAstraGroqBootstrapRequest(args.provider, args.model)) {
    for await (const event of base.streamChat({ ...args, provider: "groq" })) {
      if (event.type === "done") {
        yield {
          ...event,
          result: { ...event.result, provider: "compatible", model: args.model },
        };
      } else {
        yield event;
      }
    }
    return;
  }
  // Streaming must apply the same owner-key and Dell-NIM model selection as
  // runChat/runChatPinned. Without this, a direct stream could send the hosted
  // preset to a Dell-only endpoint, or a Dell-only model to a personal key.
  // Model resolution fails closed before any network request.
  const streamModel = args.provider === "nvidia"
    ? resolveModel(args.provider, args.model, args.providerAccess)
    : args.model;
  yield* base.streamChat({ ...args, model: streamModel });
}
