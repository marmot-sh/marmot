// @marmot-sh/zyte — Zyte API adapter for the `fetch` verb.
//
// Zyte differs from the GET-based proxy aggregators (ScrapeOps, ScraperAPI,
// ScrapingBee): it's a POST to /v1/extract with Basic auth (the API key is
// the username, password is empty). When renderJs is true we request
// `browserHtml: true` (full headless render); otherwise `httpResponseBody`
// (base64-encoded, cheaper). Both surface as raw HTML to the formatter.

import {
  AICliError,
  WEB_PROVIDER_BASE_URLS,
  formatFetchResponse,
  toAICliError,
  type WebFetchInput,
  type WebFetchPage,
  type WebFetchResult,
  type WebProviderAdapter,
} from '@marmot-sh/core';

export const PROVIDER_SLUG = 'zyte' as const;

const BASE_URL = WEB_PROVIDER_BASE_URLS.zyte;

type ZyteExtractResponse = {
  url?: string;
  statusCode?: number;
  browserHtml?: string;
  httpResponseBody?: string;
  httpResponseHeaders?: Array<{ name: string; value: string }>;
};

function buildZyteBody(target: string, input: WebFetchInput): Record<string, unknown> {
  const body: Record<string, unknown> = { url: target };
  if (input.renderJs) {
    body.browserHtml = true;
    if (typeof input.waitMs === 'number') {
      body.actions = [
        { action: 'waitForTimeout', timeout: input.waitMs / 1000 },
      ];
    }
  } else {
    body.httpResponseBody = true;
  }
  if (input.country) body.geolocation = input.country.toUpperCase();
  if (input.device === 'mobile') body.device = 'mobile';
  return body;
}

function decodeHtml(payload: ZyteExtractResponse): string {
  if (typeof payload.browserHtml === 'string') return payload.browserHtml;
  if (typeof payload.httpResponseBody === 'string') {
    // httpResponseBody is base64-encoded UTF-8 HTML.
    return Buffer.from(payload.httpResponseBody, 'base64').toString('utf-8');
  }
  return '';
}

async function zyteFetch(input: WebFetchInput): Promise<WebFetchResult> {
  if (!input.apiKey) {
    throw new AICliError(
      'auth',
      'Zyte requires --api-key or ZYTE_API_KEY.',
    );
  }
  if (!input.urls.length) {
    throw new AICliError('validation', 'At least one URL is required for fetch.');
  }
  const fetchFn = input.fetchFn ?? fetch;
  const format = input.format ?? 'html';
  const basicAuth = Buffer.from(`${input.apiKey}:`).toString('base64');

  const calls = input.urls.map(async (url) => {
    const body = buildZyteBody(url, input);
    let response: Response;
    try {
      response = await fetchFn(`${BASE_URL}/extract`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${basicAuth}`,
        },
        body: JSON.stringify(body),
        signal: input.abortSignal,
      });
    } catch (error) {
      throw toAICliError(error, 'network', `Zyte fetch request failed for ${url}.`);
    }
    if (!response.ok) {
      const category =
        response.status === 401 || response.status === 403 ? 'auth' : 'provider';
      throw new AICliError(
        category,
        `Zyte fetch failed with status ${response.status} for ${url}.`,
      );
    }
    const payload = (await response.json()) as ZyteExtractResponse;
    const html = decodeHtml(payload);
    const formatted = formatFetchResponse(html, format);
    const page: WebFetchPage = {
      url,
      status: payload.statusCode ?? response.status,
      content: formatted.content,
      format,
      title: formatted.title,
      bytes: html.length,
    };
    if (format === 'next') page.nextData = formatted.nextData;
    return page;
  });

  const settled = await Promise.allSettled(calls);
  const pages: WebFetchPage[] = [];
  const failed: string[] = [];
  for (let i = 0; i < settled.length; i += 1) {
    const r = settled[i]!;
    if (r.status === 'fulfilled') {
      pages.push(r.value);
    } else {
      failed.push(input.urls[i]!);
    }
  }
  return { provider: 'zyte', data: { pages, failed } };
}

export const zyteAdapter: WebProviderAdapter = {
  slug: 'zyte',
  name: 'Zyte',
  requiresApiKey: true,
  capabilities: {
    search: false,
    scrape: false,
    fetch: true,
    research: false,
    answer: false,
    crawl: false,
    map: false,
    findall: false,
  },
  fetch: zyteFetch,
};
