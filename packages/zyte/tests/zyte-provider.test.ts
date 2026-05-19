import { describe, expect, it } from 'vitest';

import { zyteAdapter } from '../src/index.js';

const okJson = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const errStatus = (status: number): typeof fetch =>
  (async () => new Response('', { status })) as unknown as typeof fetch;

const b64 = (s: string): string => Buffer.from(s, 'utf-8').toString('base64');

describe('zyteAdapter shape', () => {
  it('declares the expected capabilities', () => {
    expect(zyteAdapter.slug).toBe('zyte');
    expect(zyteAdapter.name).toBe('Zyte');
    expect(zyteAdapter.requiresApiKey).toBe(true);
    expect(zyteAdapter.capabilities).toEqual({
      search: false,
      scrape: false,
      fetch: true,
      research: false,
      answer: false,
      crawl: false,
      map: false,
      findall: false,
    });
    expect(typeof zyteAdapter.fetch).toBe('function');
  });
});

describe('zyteAdapter.fetch', () => {
  it('POSTs api.zyte.com/v1/extract with Basic auth and httpResponseBody=true by default', async () => {
    let capturedUrl: string | undefined;
    let capturedBody: Record<string, unknown> | undefined;
    let capturedAuth: string | undefined;
    const result = await zyteAdapter.fetch!({
      apiKey: 'zy-test',
      urls: ['https://example.com'],
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body));
        capturedAuth = (init?.headers as Record<string, string>).Authorization;
        return okJson({
          statusCode: 200,
          httpResponseBody: b64('<title>Ex</title><p>hi</p>'),
        });
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toBe('https://api.zyte.com/v1/extract');
    expect(capturedAuth).toBe(`Basic ${Buffer.from('zy-test:').toString('base64')}`);
    expect(capturedBody).toEqual({
      url: 'https://example.com',
      httpResponseBody: true,
    });
    expect(result.data.pages[0]!.status).toBe(200);
    expect(result.data.pages[0]!.content).toContain('<p>hi</p>');
    expect(result.data.pages[0]!.title).toBe('Ex');
  });

  it('renderJs=true → switches to browserHtml + adds waitForTimeout action', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    await zyteAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      renderJs: true,
      waitMs: 4000,
      country: 'us',
      device: 'mobile',
      fetchFn: (async (_u: string | URL | Request, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body));
        return okJson({ statusCode: 200, browserHtml: '<p>ok</p>' });
      }) as unknown as typeof fetch,
    });
    expect(capturedBody).toMatchObject({
      url: 'https://x.com',
      browserHtml: true,
      geolocation: 'US',
      device: 'mobile',
      actions: [{ action: 'waitForTimeout', timeout: 4 }],
    });
    expect(capturedBody).not.toHaveProperty('httpResponseBody');
  });

  it('uses upstream statusCode from Zyte response when present', async () => {
    const result = await zyteAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      fetchFn: (async () =>
        okJson({
          statusCode: 404,
          httpResponseBody: b64('<p>not found</p>'),
        })) as unknown as typeof fetch,
    });
    expect(result.data.pages[0]!.status).toBe(404);
  });

  it('format=markdown → turndown conversion', async () => {
    const result = await zyteAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      format: 'markdown',
      fetchFn: (async () =>
        okJson({
          statusCode: 200,
          httpResponseBody: b64('<h1>Hi</h1>'),
        })) as unknown as typeof fetch,
    });
    expect(result.data.pages[0]!.format).toBe('markdown');
    expect(result.data.pages[0]!.content).toContain('# Hi');
  });

  it('throws auth error when apiKey missing', async () => {
    await expect(
      zyteAdapter.fetch!({ urls: ['https://x'] }),
    ).rejects.toThrowError(/ZYTE_API_KEY/);
  });

  it('401 → URL lands in failed[]', async () => {
    const result = await zyteAdapter.fetch!({
      apiKey: 'bad',
      urls: ['https://a'],
      fetchFn: errStatus(401),
    });
    expect(result.data.pages).toEqual([]);
    expect(result.data.failed).toEqual(['https://a']);
  });
});
