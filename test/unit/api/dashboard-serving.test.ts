import { readFileSync } from 'node:fs';
import { get, type IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../../src/api/app.js';
import { notFoundBody } from '../../../src/api/plugins/error-handler.js';
import type { AppInstance } from '../../../src/api/types.js';
import { loadConfig } from '../../../src/config/index.js';
import { buildContainer } from '../../../src/container.js';
import { validWebEnv } from '../../support/env.js';

const requestId = 'req-dashboard-serving';
const dashboardRoot = new URL('../../../dashboard/', import.meta.url);
const readDashboardFile = (name: string) => readFileSync(new URL(name, dashboardRoot), 'utf8');
const index = readDashboardFile('index.html');
const outsideFixture = readFileSync(
  new URL('../../fixtures/dashboard-outside-root.txt', import.meta.url),
  'utf8',
);

describe('dashboard serving', () => {
  const container = buildContainer({
    config: loadConfig({ serviceRole: 'web', env: validWebEnv() }),
    idGenerator: { next: () => requestId },
  });
  let app: AppInstance;
  let port: string;

  beforeAll(async () => {
    app = await buildApp(container);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    port = new URL(address).port;
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await container.close();
    }
  });

  it.each(['/', '/wallets', '/.dashboard-serving-probe'])('serves the index at %s', async (url) => {
    const response = await app.inject({ method: 'GET', url });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html\b/);
    expect(response.body).toBe(index);
  });

  it.each([
    { method: 'GET', url: '/v1/dashboard-serving-missing' },
    { method: 'GET', url: '/health/dashboard-serving-missing' },
    { method: 'POST', url: '/dashboard-serving-missing' },
  ] as const)('returns the public JSON 404 for $method $url', async (request) => {
    const response = await app.inject(request);

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json\b/);
    // Matching the entire public envelope also rules out internal error details.
    expect(response.json()).toStrictEqual(notFoundBody(requestId));
  });

  it('serves the bytes and content type of a dashboard stylesheet', async () => {
    const response = await app.inject({ method: 'GET', url: '/src/styles.css' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/css\b/);
    expect(response.body).toBe(readDashboardFile('src/styles.css'));
  });

  it.each(['/../', '/%2e%2e/', '//../'])('keeps an outside file private for %s', async (prefix) => {
    // The HTTP path option sends the request target verbatim, including dot segments.
    const path = prefix + 'test/fixtures/dashboard-outside-root.txt';
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get({ host: '127.0.0.1', port, path }, resolve).on('error', reject);
    });
    response.setEncoding('utf8');
    let body = '';
    for await (const chunk of response) {
      body += chunk;
    }

    expect(body).not.toContain(outsideFixture.trim());
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html\b/);
    expect(body).toBe(index);
  });
});
