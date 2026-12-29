import { test } from 'node:test';
import assert from 'node:assert';
import {
  createLLMConfig,
  createLLMAdapter,
} from '../lib/llm-adapter.js';

test('createLLMConfig reads env with sensible defaults', (t) => {
  const oldKey = process.env.NIM_API_KEY;
  const oldModel = process.env.NIM_MODEL;
  const oldEndpoint = process.env.NIM_ENDPOINT;
  delete process.env.NIM_API_KEY;
  delete process.env.NIM_MODEL;
  delete process.env.NIM_ENDPOINT;
  try {
    const cfg = createLLMConfig();
    assert.equal(cfg.apiKey, '');
    assert.equal(cfg.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(
      cfg.endpoint,
      'https://integrate.api.nvidia.com/v1'
    );
  } finally {
    if (oldKey !== undefined) process.env.NIM_API_KEY = oldKey;
    else delete process.env.NIM_API_KEY;
    if (oldModel !== undefined) process.env.NIM_MODEL = oldModel;
    else delete process.env.NIM_MODEL;
    if (oldEndpoint !== undefined) process.env.NIM_ENDPOINT = oldEndpoint;
    else delete process.env.NIM_ENDPOINT;
  }
});

test('createLLMAdapter throws when no API key', async (t) => {
  const adapter = createLLMAdapter({ apiKey: '', endpoint: 'http://x', model: 'm' });
  await assert.rejects(adapter.callModel([]), /NIM_API_KEY is not configured/);
});

test('parseStructuredResponse extracts JSON from code fence', (t) => {
  const adapter = createLLMAdapter();
  const result = adapter.parseStructuredResponse(
    "Here is my reply:\n```json\n{\"message\":\"hi\",\"action\":\"counteroffer\",\"offer\":25}\n```"
  );
  assert.equal(result.message, 'hi');
  assert.equal(result.action, 'counteroffer');
  assert.equal(result.offer, 25);
});

test('parseStructuredResponse extracts raw JSON object', (t) => {
  const adapter = createLLMAdapter();
  const result = adapter.parseStructuredResponse(
    "Some text {\"message\":\"hi\",\"action\":\"reject\",\"offer\":null} more text"
  );
  assert.equal(result.action, 'reject');
  assert.equal(result.offer, null);
});

test('parseStructuredResponse throws on invalid JSON', (t) => {
  const adapter = createLLMAdapter();
  assert.throws(() => adapter.parseStructuredResponse('not json at all'), /valid JSON/);
});

test('validateAndBuild returns normalized response', (t) => {
  const adapter = createLLMAdapter();
  const state = { cash: 100, negotiation: { status: 'open', currentOffer: 30, askingPrice: 30 } };
  const result = adapter.validateAndBuild(state, state.negotiation, {
    message: '  I accept  ',
    action: 'accept',
    offer: 30,
  });
  assert.equal(result.message, 'I accept');
  assert.equal(result.action, 'accept');
  assert.equal(result.offer, 30);
});

test('validateAndBuild throws on invalid action', (t) => {
  const adapter = createLLMAdapter();
  const state = { cash: 100, negotiation: { status: 'open', currentOffer: 30 } };
  assert.throws(
    () => adapter.validateAndBuild(state, state.negotiation, { message: 'x', action: 'nonsense' }),
    /missing valid action/
  );
});

test('validateAndBuild throws on insufficient cash', (t) => {
  const adapter = createLLMAdapter();
  const state = { cash: 5, negotiation: { status: 'open', currentOffer: 30 } };
  assert.throws(
    () => adapter.validateAndBuild(state, state.negotiation, { message: 'x', action: 'accept', offer: 30 }),
    /Insufficient cash/
  );
});
