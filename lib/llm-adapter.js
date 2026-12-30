import { validateAction, ACTIONS } from './negotiation.js';

const DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const DEFAULT_ENDPOINT = 'https://integrate.api.nvidia.com/v1';

// Build LLM configuration from environment. The API key is server-side only
// and is never returned to the browser or included in save files.
export function createLLMConfig() {
  return {
    apiKey: process.env.NIM_API_KEY || '',
    endpoint: process.env.NIM_ENDPOINT || DEFAULT_ENDPOINT,
    model: process.env.NIM_MODEL || DEFAULT_MODEL,
  };
}

// Create an LLM adapter bound to a config. All NIM calls happen server-side.
export function createLLMAdapter(config = createLLMConfig()) {
  return {
    config,

    // Call the NVIDIA NIM chat completions endpoint (OpenAI-compatible).
    async callModel(messages) {
      if (!config.apiKey) {
        throw new Error('NIM_API_KEY is not configured on the server');
      }
      const res = await fetch(`${config.endpoint}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages,
          temperature: 0.7,
        }),
      });
      if (!res.ok) {
        let detail = '';
        try {
          const err = await res.json();
          detail = err.message || JSON.stringify(err);
        } catch (_) {
          detail = await res.text().catch(() => '');
        }
        throw new Error(`NIM API error: ${res.status} ${detail}`);
      }
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    },

    // Extract a JSON object from the model's raw response text.
    parseStructuredResponse(text) {
      let jsonText = text.trim();
      const fenceMatch = text.match(/```json\n([\s\S]*?)\n```/);
      if (fenceMatch) {
        jsonText = fenceMatch[1].trim();
      } else {
        const braceStart = text.indexOf('{');
        const braceEnd = text.lastIndexOf('}');
        if (braceStart !== -1 && braceEnd > braceStart) {
          jsonText = text.slice(braceStart, braceEnd + 1);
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
      const { message, action, offer } = parsed;

      if (!message || typeof message !== 'string') {
        throw new Error('Model response missing message');
      }
      if (!action || !Object.values(ACTIONS).includes(action)) {
        throw new Error(`Model response missing valid action: ${action}`);
      }

      let normalizedOffer = offer;
      if (typeof normalizedOffer === 'string') {
        const match = normalizedOffer.replace(/,/g, '').match(/\\d+(?:\\.\\d+)?/);
        normalizedOffer = match ? Number(match[0]) : null;
      }
      if (typeof normalizedOffer !== 'number' || !Number.isFinite(normalizedOffer)) {
        normalizedOffer = null;
      }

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
