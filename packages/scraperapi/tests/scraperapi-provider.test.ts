import { describe, expect, it } from 'vitest';

import { scraperapiAdapter } from '../src/index.js';

const html = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } });

const errStatus = (status: number): typeof fetch =>
  (async () => new Response('', { status })) as unknown as typeof fetch;

describe('scraperapiAdapter shape', () => {
  it('declares the expected capabilities', () => {
    expect(scraperapiAdapter.slug).toBe('scraperapi');
    expect(scraperapiAdapter.name).toBe('ScraperAPI');
    expect(scraperapiAdapter.requiresApiKey).toBe(true);
    expect(scraperapiAdapter.capabilities).toEqual({
      search: false,
      scrape: false,
      fetch: true,
      research: false,
      answer: false,
      crawl: false,
      map: false,
      findall: false,
    });
    expect(typeof scraperapiAdapter.fetch).toBe('function');
  });
});

describe('scraperapiAdapter.fetch', () => {
  it('GETs api.scraperapi.com with api_key + url query params', async () => {
    let capturedUrl: string | undefined;
    const result = await scraperapiAdapter.fetch!({
      apiKey: 'sa-test',
      urls: ['https://example.com'],
      fetchFn: (async (url: string | URL | Request) => {
        capturedUrl = String(url);
        return html('<title>Ex</title><p>hi</p>');
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('https://api.scraperapi.com/');
    expect(capturedUrl).toContain('api_key=sa-test');
    expect(capturedUrl).toContain('url=https%3A%2F%2Fexample.com');
    expect(result.provider).toBe('scraperapi');
    expect(result.data.pages[0]!.content).toContain('<p>hi</p>');
    expect(result.data.pages[0]!.title).toBe('Ex');
  });

  it('maps flags: render, country_code, premium, wait, device_type', async () => {
    let capturedUrl: string | undefined;
    await scraperapiAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      renderJs: true,
      country: 'GB',
      premium: true,
      waitMs: 1500,
      device: 'mobile',
      fetchFn: (async (u: string | URL | Request) => {
        capturedUrl = String(u);
        return html('<p>ok</p>');
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('render=true');
    expect(capturedUrl).toContain('country_code=gb');
    expect(capturedUrl).toContain('premium=true');
    expect(capturedUrl).toContain('wait=1500');
    expect(capturedUrl).toContain('device_type=mobile');
  });

  it('format=text → strips tags and script content', async () => {
    const result = await scraperapiAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      format: 'text',
      fetchFn: (async () =>
        html('<script>evil()</script><h1>Hello</h1><p>world</p>')) as unknown as typeof fetch,
    });
    expect(result.data.pages[0]!.format).toBe('text');
    expect(result.data.pages[0]!.content).toContain('Hello');
    expect(result.data.pages[0]!.content).toContain('world');
    expect(result.data.pages[0]!.content).not.toContain('evil');
    expect(result.data.pages[0]!.content).not.toContain('<');
  });

  it('throws auth error when apiKey missing', async () => {
    await expect(
      scraperapiAdapter.fetch!({ urls: ['https://x'] }),
    ).rejects.toThrowError(/SCRAPERAPI_API_KEY/);
  });

  it('403 → URL lands in failed[]', async () => {
    const result = await scraperapiAdapter.fetch!({
      apiKey: 'bad',
      urls: ['https://a'],
      fetchFn: errStatus(403),
    });
    expect(result.data.pages).toEqual([]);
    expect(result.data.failed).toEqual(['https://a']);
  });
});
