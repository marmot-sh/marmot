import { describe, expect, it } from 'vitest';

import { scrapeopsAdapter } from '../src/index.js';

const html = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } });

const errStatus = (status: number): typeof fetch =>
  (async () => new Response('', { status })) as unknown as typeof fetch;

describe('scrapeopsAdapter shape', () => {
  it('declares the expected capabilities', () => {
    expect(scrapeopsAdapter.slug).toBe('scrapeops');
    expect(scrapeopsAdapter.name).toBe('ScrapeOps');
    expect(scrapeopsAdapter.requiresApiKey).toBe(true);
    expect(scrapeopsAdapter.capabilities).toEqual({
      search: false,
      scrape: false,
      fetch: true,
      research: false,
      answer: false,
      crawl: false,
      map: false,
      findall: false,
    });
    expect(typeof scrapeopsAdapter.fetch).toBe('function');
    expect(scrapeopsAdapter.search).toBeUndefined();
    expect(scrapeopsAdapter.scrape).toBeUndefined();
  });
});

describe('scrapeopsAdapter.fetch', () => {
  it('GETs proxy.scrapeops.io with api_key + url query params', async () => {
    let capturedUrl: string | undefined;
    const result = await scrapeopsAdapter.fetch!({
      apiKey: 'sops-test',
      urls: ['https://example.com'],
      fetchFn: (async (url: string | URL | Request) => {
        capturedUrl = String(url);
        return html('<title>Ex</title><h1>Hi</h1>');
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('https://proxy.scrapeops.io/v1/');
    expect(capturedUrl).toContain('api_key=sops-test');
    expect(capturedUrl).toContain('url=https%3A%2F%2Fexample.com');
    expect(result.provider).toBe('scrapeops');
    expect(result.data.pages).toHaveLength(1);
    expect(result.data.pages[0]!.url).toBe('https://example.com');
    expect(result.data.pages[0]!.status).toBe(200);
    expect(result.data.pages[0]!.format).toBe('html');
    expect(result.data.pages[0]!.content).toContain('<h1>Hi</h1>');
    expect(result.data.pages[0]!.title).toBe('Ex');
    expect(result.data.pages[0]!.bytes).toBeGreaterThan(0);
    expect(result.data.failed).toEqual([]);
  });

  it('maps common flags to ScrapeOps query params', async () => {
    let capturedUrl: string | undefined;
    await scrapeopsAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      renderJs: true,
      country: 'US',
      premium: true,
      waitMs: 2000,
      device: 'mobile',
      fetchFn: (async (u: string | URL | Request) => {
        capturedUrl = String(u);
        return html('<p>ok</p>');
      }) as unknown as typeof fetch,
    });
    expect(capturedUrl).toContain('render_js=true');
    expect(capturedUrl).toContain('country=us');
    expect(capturedUrl).toContain('premium=true');
    expect(capturedUrl).toContain('wait=2000');
    expect(capturedUrl).toContain('device_type=mobile');
  });

  it('format=markdown → returns turndown-converted content', async () => {
    const result = await scrapeopsAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://x.com'],
      format: 'markdown',
      fetchFn: (async () => html('<h1>Hi</h1>')) as unknown as typeof fetch,
    });
    expect(result.data.pages[0]!.format).toBe('markdown');
    expect(result.data.pages[0]!.content).toContain('# Hi');
  });

  it('format=next → extracts __NEXT_DATA__ and leaves content empty', async () => {
    const result = await scrapeopsAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://nx.com'],
      format: 'next',
      fetchFn: (async () =>
        html(
          '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"foo":1}}}</script>',
        )) as unknown as typeof fetch,
    });
    expect(result.data.pages[0]!.format).toBe('next');
    expect(result.data.pages[0]!.content).toBe('');
    expect(result.data.pages[0]!.nextData).toEqual({
      props: { pageProps: { foo: 1 } },
    });
  });

  it('multi-URL: partial failures land in `failed`', async () => {
    let n = 0;
    const result = await scrapeopsAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://a.com', 'https://b.com', 'https://c.com'],
      fetchFn: (async () => {
        n += 1;
        if (n === 2) return new Response('', { status: 500 });
        return html('<p>ok</p>');
      }) as unknown as typeof fetch,
    });
    expect(result.data.pages).toHaveLength(2);
    expect(result.data.failed).toEqual(['https://b.com']);
  });

  it('throws auth error when apiKey missing', async () => {
    await expect(
      scrapeopsAdapter.fetch!({ urls: ['https://x'] }),
    ).rejects.toThrowError(/SCRAPEOPS_API_KEY/);
  });

  it('throws when urls is empty', async () => {
    await expect(
      scrapeopsAdapter.fetch!({ apiKey: 'k', urls: [] }),
    ).rejects.toThrowError(/At least one URL/);
  });

  it('401 → URL lands in failed[]', async () => {
    const result = await scrapeopsAdapter.fetch!({
      apiKey: 'bad',
      urls: ['https://a'],
      fetchFn: errStatus(401),
    });
    expect(result.data.pages).toEqual([]);
    expect(result.data.failed).toEqual(['https://a']);
  });

  it('429 → URL lands in failed[]', async () => {
    const result = await scrapeopsAdapter.fetch!({
      apiKey: 'k',
      urls: ['https://a'],
      fetchFn: errStatus(429),
    });
    expect(result.data.pages).toEqual([]);
    expect(result.data.failed).toEqual(['https://a']);
  });
});

// Live test — only runs when SCRAPEOPS_API_KEY is exported in the env.
// Uses example.com (stable, free of bot protections) so credit cost is minimal.
describe('scrapeopsAdapter.fetch (live)', () => {
  it.skipIf(!process.env.SCRAPEOPS_API_KEY)(
    'fetches https://example.com via the real ScrapeOps API',
    async () => {
      const result = await scrapeopsAdapter.fetch!({
        urls: ['https://example.com'],
        apiKey: process.env.SCRAPEOPS_API_KEY,
      });
      expect(result.data.failed).toEqual([]);
      expect(result.data.pages).toHaveLength(1);
      expect(result.data.pages[0]!.status).toBe(200);
      expect(result.data.pages[0]!.content).toContain('Example Domain');
    },
    30_000,
  );
});
