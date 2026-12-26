import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/create-test-app';

describe('auth feature routing', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it.each([
    ['/auth/login', { email: '', password: '' }],
    ['/auth/token/refresh', {}],
    ['/auth/logout', {}],
    ['/auth/invites/inspect', {}],
    ['/auth/invites/accept', {}],
    ['/auth/admin/invites', {}],
  ])('routes %s to its feature declaration', async (path, body) => {
    const response = await fetch(`${testApp.url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(response.status).not.toBe(404);
  });

  it.each(['/auth/logout-all', '/auth/me', '/api/tasks'])('routes protected endpoint %s through auth guards', async (path) => {
    const response = await fetch(`${testApp.url}${path}`, { method: path === '/auth/me' ? 'GET' : 'POST' });
    expect(response.status).toBe(401);
  });

  // Os tetos das rotas do proxy, com quem tem credencial, estao em `server/proxy.routes.test.ts`.
  it('recusa quem não se identificou sem olhar o tamanho do corpo, e mantém o teto do login', async () => {
    const post = (path: string, bytes: number) =>
      fetch(`${testApp.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ result: 'a'.repeat(bytes) }),
      });

    expect((await post('/api/tasks/daily-reading', 2 * 1024 * 1024)).status).toBe(401);
    expect((await post('/api/transcription-worker/deliver', 5 * 1024 * 1024)).status).toBe(401);
    // O login identifica a pessoa pelo corpo: ele e lido, dentro do teto comum.
    expect((await post('/auth/login', 200 * 1024)).status).toBe(413);
  });

  it('keeps the JWKS transport endpoint outside feature modules', async () => {
    const response = await fetch(`${testApp.url}/.well-known/jwks.json`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ keys: [] });
  });
});
