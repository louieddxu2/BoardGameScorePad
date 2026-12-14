import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from './ai-generator.js';

const request = (stage, options = {}) => {
  const task = {
    stage, game: 'Test', language: 'en',
    inputs: [{ player: 1, field: 1, name: 'Mia', color: 'red', kind: 'number', item: 'coins', image: 1, view: 'other' }],
    ...options,
  };
  const form = new FormData();
  form.set('turnstileToken', 'token');
  form.set('scorePhoto', JSON.stringify(task));
  form.set('modelName', 'gemini-3-flash-preview');
  const file = new File(['photo'], 'board.jpg', { type: 'image/jpeg' });
  file.arrayBuffer = async () => Uint8Array.of(1, 2, 3).buffer;
  form.set('image_0', file);
  return { method: 'POST', headers: new Headers(), formData: async () => form };
};

const verified = () => Response.json({ success: true, action: 'ai_generate' });
const upstream = (value, overrides = {}) => Response.json({
  modelVersion: 'gemini-2.5-flash-lite',
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
  ...overrides,
});

describe('photo scoring API', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_API_KEY', 'secret');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'verification');
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([['locate', 'regions'], ['read', 'readings'], ['check', 'readings'], ['positions', 'readings'], ['grid', 'boards']])(
    'pins %s to Flash-Lite even if the client requests another model', async (stage, key) => {
      fetch.mockResolvedValueOnce(verified()).mockResolvedValueOnce(upstream({ [key]: [] }));
      const response = await handler(request(stage));
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ [key]: [] });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(fetch.mock.calls[0][0]).toContain('turnstile');
      const [url, options] = fetch.mock.calls[1];
      expect(url).toMatch(/\/gemini-2\.5-flash-lite:generateContent$/);
      const body = JSON.parse(options.body);
      expect(body.generationConfig.responseJsonSchema.required).toEqual([key]);
      expect(body.contents[0].parts[0].inlineData.mimeType).toBe('image/jpeg');
      expect(JSON.stringify(body)).not.toContain('secret');
    });

  it('rejects invalid metadata, image references and missing photos before verification', async () => {
    const noPhoto = request('read');
    (await noPhoto.formData()).delete('image_0');
    for (const req of [request('other'), request('read', { inputs: [] }), noPhoto, request('read', {
      inputs: [{ player: 1, field: 1, name: 'a', color: 'blue', kind: 'list', item: 'cards', image: 5, view: 'other' }],
    })]) expect((await handler(req)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not send a photo on failed verification', async () => {
    fetch.mockResolvedValueOnce(Response.json({ success: true, action: 'other' }));
    expect((await handler(request('read'))).status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses redirection, truncated replies and rate limits without falling back to another model', async () => {
    for (const result of [
      upstream({ readings: [] }, { modelVersion: 'different-model' }),
      upstream({ readings: [] }, { candidates: [{ finishReason: 'MAX_TOKENS' }] }),
      upstream({ columns: [] }), new Response('limit', { status: 429 }),
    ]) {
      fetch.mockClear().mockResolvedValueOnce(verified()).mockResolvedValueOnce(result);
      const response = await handler(request('read'));
      expect(response.status).toBe(result.status === 429 ? 429 : 502);
      expect(fetch).toHaveBeenCalledTimes(2);
    }
  });
});
