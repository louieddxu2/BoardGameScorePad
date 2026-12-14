import { afterEach, expect, it, vi } from 'vitest';
import handler from './ai-generator.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['production', 'production', 'localhost', 404],
  ['development', 'preview', 'localhost', 404],
  ['development', 'development', 'example.org', 404],
  ['development', 'development', 'localhost', 400],
])('checks photo scoring access on %s/%s/%s', async (runtime, deployment, host, status) => {
  vi.stubEnv('NODE_ENV', runtime);
  vi.stubEnv('VERCEL_ENV', deployment);
  vi.stubEnv('GEMINI_API_KEY', 'test');
  vi.stubGlobal('fetch', vi.fn());
  const form = new FormData();
  // Only local development should reach task validation.
  form.set('scorePhoto', 'invalid');
  const response = await handler({
    method: 'POST', headers: new Headers(), url: 'http://' + host + '/api/ai-generator',
    formData: async () => form,
  });
  expect(response.status).toBe(status);
  expect(fetch).not.toHaveBeenCalled();
});
