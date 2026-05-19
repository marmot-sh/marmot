// @marmot-sh/scrapeops — ScrapeOps Proxy Aggregator adapter for the `fetch` verb.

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

export const PROVIDER_SLUG = 'scrapeops' as const;

const BASE_URL = WEB_PROVIDER_BASE_URLS.scrapeops;

function buildScrapeOpsUrl(target: string, input: WebFetchInput): string {
  const u = new URL(BASE_URL + '/');
  u.searchParams.set('api_key', input.apiKey as string);
  u.searchParams.set('url', target);
  if (input.renderJs) u.searchParams.set('render_js', 'true');
  if (input.country) u.searchParams.set('country', input.country.toLowerCase());
  if (input.premium) u.searchParams.set('premium', 'true');
  if (typeof input.waitMs === 'number') u.searchParams.set('wait', String(input.waitMs));
  if (input.device) u.searchParams.set('device_type', input.device);
  return u.toString();
}

async function scrapeopsFetch(input: WebFetchInput): Promise<WebFetchResult> {
  if (!input.apiKey) {
    throw new AICliError(
      'auth',
      'ScrapeOps requires --api-key or SCRAPEOPS_API_KEY.',
    );
  }
  if (!input.urls.length) {
    throw new AICliError('validation', 'At least one URL is required for fetch.');
  }
  const fetchFn = input.fetchFn ?? fetch;
  const format = input.format ?? 'html';

  const calls = input.urls.map(async (url) => {
    const apiUrl = buildScrapeOpsUrl(url, input);
    let response: Response;
    try {
      response = await fetchFn(apiUrl, { signal: input.abortSignal });
    } catch (error) {
      throw toAICliError(error, 'network', `ScrapeOps fetch request failed for ${url}.`);
    }
    if (!response.ok) {
      const category =
        response.status === 401 || response.status === 403 ? 'auth' : 'provider';
      throw new AICliError(
        category,
        `ScrapeOps fetch failed with status ${response.status} for ${url}.`,
      );
    }
    const html = await response.text();
    const formatted = formatFetchResponse(html, format);
    const page: WebFetchPage = {
      url,
      status: response.status,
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
  return { provider: 'scrapeops', data: { pages, failed } };
}

export const scrapeopsAdapter: WebProviderAdapter = {
  slug: 'scrapeops',
  name: 'ScrapeOps',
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
  fetch: scrapeopsFetch,
};
