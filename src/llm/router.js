// LLM router: try providers in order (Gemini free tier -> Claude Haiku), fall back on error/timeout.
import { config } from '../config.js';
import { mockProvider } from './mock.js';

class ProviderError extends Error {
  constructor(provider, message, { status, retryable = true } = {}) {
    super(`${provider}: ${message}`);
    this.provider = provider;
    this.status = status;
    this.retryable = retryable;
  }
}

export function extractJson(text) {
  if (!text) throw new Error('empty response');
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON object in response');
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function withTimeout(fn, ms) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await fn(ac.signal);
  } finally {
    clearTimeout(timer);
  }
}

const gemini = {
  name: 'gemini',
  available: () => Boolean(config.llm.geminiKey),
  async call({ staticSystem, dynamicSystem, user }, signal) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.llm.geminiModel}:generateContent`;
    const generationConfig = { responseMimeType: 'application/json', temperature: 0.9, maxOutputTokens: 800 };
    if (config.llm.geminiThinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: config.llm.geminiThinkingLevel };
    const res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.llm.geminiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${staticSystem}\n\n${dynamicSystem}` }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new ProviderError('gemini', `HTTP ${res.status} ${body.slice(0, 200)}`, { status: res.status });
    }
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
    const u = data.usageMetadata || {};
    return {
      text,
      usage: { input: u.promptTokenCount, output: u.candidatesTokenCount, cached: u.cachedContentTokenCount ?? 0 },
    };
  },
};

const claude = {
  name: 'claude',
  available: () => Boolean(config.llm.anthropicKey),
  async call({ staticSystem, dynamicSystem, user }, signal) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.llm.anthropicKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.llm.claudeModel,
        max_tokens: 800,
        // The static rules/personas block is identical on every call -> prompt caching.
        system: [
          { type: 'text', text: staticSystem, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: dynamicSystem },
        ],
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new ProviderError('claude', `HTTP ${res.status} ${body.slice(0, 200)}`, { status: res.status });
    }
    const data = await res.json();
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    const u = data.usage || {};
    return {
      text,
      usage: {
        input: u.input_tokens,
        output: u.output_tokens,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
      },
    };
  },
};

const PROVIDERS = { gemini, claude, mock: mockProvider };

export function createRouter({ order = config.llm.order, timeoutMs = config.llm.timeoutMs, logger = console } = {}) {
  const chain = order.map((n) => PROVIDERS[n]).filter((p) => p && p.available());
  if (!chain.length) chain.push(mockProvider);

  return {
    providers: chain.map((p) => p.name),
    /** Ask for a JSON object. Returns { data, provider, ms, usage }. */
    async json(task, { staticSystem, dynamicSystem, user }) {
      const errors = [];
      const attempts = chain.flatMap((p) => [p, p]); // one retry per provider (Gemini free tier has latency spikes)
      for (const p of attempts) {
        const t0 = Date.now();
        try {
          const { text, usage } = await withTimeout((signal) => p.call({ staticSystem, dynamicSystem, user, task }, signal), timeoutMs);
          const data = extractJson(text);
          const ms = Date.now() - t0;
          logger.info?.(`[llm] task=${task} provider=${p.name} ms=${ms} usage=${JSON.stringify(usage)}`);
          return { data, provider: p.name, ms, usage };
        } catch (err) {
          const msg = err.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : err.message;
          errors.push(`${p.name}: ${msg}`);
          logger.warn?.(`[llm] task=${task} provider=${p.name} failed: ${msg}`);
        }
      }
      throw new Error(`All LLM providers failed: ${errors.join(' | ')}`);
    },
  };
}
