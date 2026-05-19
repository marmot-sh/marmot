// @marmot-sh/scrapingbee — ScrapingBee adapter for the `fetch` verb.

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

export const PROVIDER_SLUG = 'scrapingbee' as const;

const BASE_URL = WEB_PROVIDER_BASE_URLS.scrapingbee;

function buildScrapingBeeUrl(target: string, input: WebFetchInput): string {
  const u = new URL(BASE_URL + '/');
  u.searchParams.set('api_key', input.apiKey as string);
  u.searchParams.set('url', target);
  // ScrapingBee defaults render_js=true; when caller didn't ask for JS we
  // explicitly disable it so we get raw HTML (cheaper and more predictable).
  u.searchParams.set('render_js', input.renderJs ? 'true' : 'false');
  if (input.country) u.searchParams.set('country_code', input.country.toLowerCase());
  if (input.premium) u.searchParams.set('premium_proxy', 'true');
  if (typeof input.waitMs === 'number') u.searchParams.set('wait', String(input.waitMs));
  if (input.device) u.searchParams.set('device', input.device);
  return u.toString();
}

async function scrapingbeeFetch(input: WebFetchInput): Promise<WebFetchResult> {
  if (!input.apiKey) {
    throw new AICliError(
      'auth',
      'ScrapingBee requires --api-key or SCRAPINGBEE_API_KEY.',
    );
  }
  if (!input.urls.length) {
    throw new AICliError('validation', 'At least one URL is required for fetch.');
  }
  const fetchFn = input.fetchFn ?? fetch;
  const format = input.format ?? 'html';

  const calls = input.urls.map(async (url) => {
    const apiUrl = buildScrapingBeeUrl(url, input);
    let response: Response;
    try {
      response = await fetchFn(apiUrl, { signal: input.abortSignal });
    } catch (error) {
      throw toAICliError(error, 'network', `ScrapingBee fetch request failed for ${url}.`);
    }
    if (!response.ok) {
      const category =
        response.status === 401 || response.status === 403 ? 'auth' : 'provider';
      throw new AICliError(
        category,
        `ScrapingBee fetch failed with status ${response.status} for ${url}.`,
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
  return { provider: 'scrapingbee', data: { pages, failed } };
}

export const scrapingbeeAdapter: WebProviderAdapter = {
  slug: 'scrapingbee',
  name: 'ScrapingBee',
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
  fetch: scrapingbeeFetch,
};
