import { describe, expect, it } from 'vitest';

import { scrapingbeeAdapter } from '../src/index.js';

const html = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } });

const errStatus = (status: number): typeof fetch =>
  (async () => new Response('', { status })) as unknown as typeof fetch;

describe('scrapingbeeAdapter shape', () => {
  it('declares the expected capabilities', () => {
    expect(scrapingbeeAdapter.slug).toBe('scrapingbee');
    expect(scrapingbeeAdapter.name).toBe('ScrapingBee');
    expect(scrapingbeeAdapter.requiresApiKey).toBe(true);
    expect(scrapingbeeAdapter.capabilities).toEqual({
      search: false,
      scrape: false,
      fetch: true,
      research: false,
      answer: false,
      crawl: false,
      map: false,
      findall: false,
    });
    expect(typeof scrapingbeeAdapter.fetch).toBe('function');
  });
});

describe('scrapingbeeAdapter.fetch', () => {
  it('GETs app.scrapingbee.com/api/v1 with api_key, url, and render_js=false by default', async () => {
    let capturedUrl: string | undefined;
    const result = await scrapingbeeAdapter.fetch!({
      apiKey: 'sb-test',
      urls: ['https://example.com'],
      fetchFn: (async (url: string | URL | Request) => {
        capturedUrl = String(url);
        return html('<title>Ex</title><h1>Hi</h1>');
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('https://app.scrapingbee.com/api/v1/');
    expect(capturedUrl).toContain('api_key=sb-test');
    expect(capturedUrl).toContain('url=https%3A%2F%2Fexample.com');
    expect(capturedUrl).toContain('render_js=false');
    expect(result.data.pages[0]!.title).toBe('Ex');
  });

  it('maps flags: render_js, country_code, premium_proxy, wait, device', async () => {
    let capturedUrl: string | undefined;
    await scrapingbeeAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      renderJs: true,
      country: 'DE',
      premium: true,
      waitMs: 3000,
      device: 'mobile',
      fetchFn: (async (u: string | URL | Request) => {
        capturedUrl = String(u);
        return html('<p>ok</p>');
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('render_js=true');
    expect(capturedUrl).toContain('country_code=de');
    expect(capturedUrl).toContain('premium_proxy=true');
    expect(capturedUrl).toContain('wait=3000');
    expect(capturedUrl).toContain('device=mobile');
  });

  it('throws auth error when apiKey missing', async () => {
    await expect(
      scrapingbeeAdapter.fetch!({ urls: ['https://x'] }),
    ).rejects.toThrowError(/SCRAPINGBEE_API_KEY/);
  });

  it('401 → URL lands in failed[]', async () => {
    const result = await scrapingbeeAdapter.fetch!({
      apiKey: 'bad',
      urls: ['https://a'],
      fetchFn: errStatus(401),
    });
    expect(result.data.pages).toEqual([]);
    expect(result.data.failed).toEqual(['https://a']);
  });
});
