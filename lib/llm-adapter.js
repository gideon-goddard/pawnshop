import { validateAction, ACTIONS } from './negotiation.js';

const DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const DEFAULT_ENDPOINT = 'https://integrate.api.nvidia.com/v1';

export function normalizeOffer(offer) {
  let value = offer;
  if (typeof value === 'string') {
    const match = value.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
    value = match ? Number(match[0]) : null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

// Build LLM configuration from environment. The API key is server-side only
// and is never returned to the browser or included in save files.
export function createLLMConfig() {
  const model = process.env.NIM_MODEL || DEFAULT_MODEL;
  const endpoint = process.env.NIM_ENDPOINT || DEFAULT_ENDPOINT;
  const enableThinkingEnv = process.env.NIM_ENABLE_THINKING;
  const enableThinking = enableThinkingEnv === 'true'
    ? true
    : enableThinkingEnv === 'false'
      ? false
      : !/nemotron/i.test(model);
  const timeoutMs = Number(process.env.NIM_TIMEOUT_MS) || 45000;
  const maxTokens = Number(process.env.NIM_MAX_TOKENS) || 400;
  return {
    apiKey: process.env.NIM_API_KEY || '',
    endpoint,
    model,
    enableThinking,
    timeoutMs,
    maxTokens,
  };
}

// Create an LLM adapter bound to a config. All NIM calls happen server-side.
export function createLLMAdapter(config = createLLMConfig()) {
  return {
    config,

    // Call the NVIDIA NIM chat completions endpoint (OpenAI-compatible).
    async callModel(messages, { maxTokens, temperature = 0.7 } = {}) {
      if (!config.apiKey) {
        throw new Error('NIM_API_KEY is not configured on the server');
      }
      const base = config.endpoint.replace(/\/+$/, '');
      const timeoutMs = config.timeoutMs ?? 45000;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      const body = {
        model: config.model,
        messages,
        temperature,
        max_tokens: maxTokens ?? config.maxTokens ?? 400,
      };
      // Nemotron 3.x/3.5 models generate long chain-of-thought traces by
      // default, causing 30-60s+ latency on simple JSON turns. Disable
      // thinking by default unless NIM_ENABLE_THINKING=true.
      if (config.enableThinking === false) {
        body.chat_template_kwargs = { enable_thinking: false };
      }

      let res;
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        if (err?.name === 'AbortError') {
          const timeoutErr = new Error(
            `NIM API timed out after ${Math.round(timeoutMs / 1000)}s (model: ${config.model})`
          );
          timeoutErr.name = 'AbortError';
          timeoutErr.status = 504;
          throw timeoutErr;
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
      }
      if (!res.ok) {
        let detail = '';
        try {
          const err = await res.json();
          detail = err.message || JSON.stringify(err);
        } catch (_) {
          detail = await res.text().catch(() => '');
        }
        const error = new Error(`NIM API error: ${res.status} ${detail}`);
        error.status = res.status;
        throw error;
      }
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    },

    // Extract a JSON object from the model's raw response text.
    parseStructuredResponse(text) {
      // Strip any reasoning/thinking tags emitted before the final JSON.
      const cleaned = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      let jsonText = cleaned;
      const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
      if (fenceMatch) {
        jsonText = fenceMatch[1].trim();
      } else {
        const braceStart = cleaned.indexOf('{');
        const braceEnd = cleaned.lastIndexOf('}');
        if (braceStart !== -1 && braceEnd > braceStart) {
          jsonText = cleaned.slice(braceStart, braceEnd + 1);
        }
      }
      let parsed;
      try {
        parsed = JSON.parse(jsonText);
      } catch (err) {
        throw new Error('Model response did not contain valid JSON');
      }
      return parsed;
    },

    // Validate a parsed model response against authoritative game state.
    validateAndBuild(state, negotiation, parsed) {
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Model response must be a JSON object');
      }
      const { message, action, offer } = parsed;

      if (!message || typeof message !== 'string') {
        throw new Error('Model response missing message');
      }
      if (!action || !Object.values(ACTIONS).includes(action)) {
        throw new Error(`Model response missing valid action: ${action}`);
      }

      const normalizedOffer = normalizeOffer(offer);

      const errors = validateAction(state, { action, offer: normalizedOffer });
      if (errors.length) {
        throw new Error(`Invalid model action: ${errors.join('; ')}`);
      }

      return {
        message: message.trim(),
        action,
        offer: normalizedOffer,
      };
    },

    // Full turn: build messages from context, call the model, parse and
    // validate the structured response. The returned action is safe to apply.
    async getCustomerResponse(context, state, negotiation) {
      const messages = [
        { role: 'system', content: context.systemPrompt },
        ...context.messages,
      ];
      const text = await this.callModel(messages);
      const parsed = this.parseStructuredResponse(text);
      return this.validateAndBuild(state, negotiation, parsed);
    },
  };
}
