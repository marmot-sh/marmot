import { Command } from 'commander';

import {
  AICliError,
  assertProviderEnabled,
  readMarmotConfig,
  resolveProviderAuth,
  resolveRetryOptions,
  resolveWebVerbDefaults,
  runWithRetries,
  withSpinner,
  type StatusStream,
  type WebFetchFormat,
  type WebFetchInput,
} from '@marmot-sh/core';

import {
  assertProviderSupportsVerb,
  getWebProviderAdapter,
} from '../providers/web-index.js';
import { withResponseCache } from '../providers/cache-wrap.js';
import { makeRetryNotifier } from '../lib/retry-notifier.js';
import {
  mergeLists,
  readListStdin,
  writeEnvelope,
  type DataVerbDependencies,
} from '../lib/data-verb-io.js';
import { withPreset } from '../lib/with-preset.js';
import { withUsageLogging } from '../lib/usage-recorder.js';
import { resolveSessionBinding } from '../lib/session-binding.js';
import { isDryRun, emitDryRun } from '../lib/dry-run.js';

const FETCH_FORMATS: readonly WebFetchFormat[] = ['html', 'markdown', 'text', 'next'];

export type FetchCommandOptions = {
  provider?: string;
  apiKey?: string;
  urls?: string[];
  format?: WebFetchFormat;
  renderJs?: boolean;
  country?: string;
  premium?: boolean;
  wait?: string | number;
  device?: 'desktop' | 'mobile';
  raw?: boolean;
  cache?: boolean;
  refresh?: boolean;
  retries?: string | number;
  timeout?: string | number;
  output?: string;
  quiet?: boolean;
  preset?: string;
  preset_id?: string;
  session?: string;
};

export type FetchCommandDependencies = DataVerbDependencies & {
  env?: NodeJS.ProcessEnv;
  stdout?: { write(s: string): boolean | void };
  stderr?: StatusStream;
  fetchFn?: typeof fetch;
};

function parseWaitMs(raw: string | number | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new AICliError('validation', `--wait must be a non-negative integer (ms), got "${raw}".`);
  }
  return Math.floor(n);
}

export async function handleFetchCommand(
  positionalUrls: string[],
  options: FetchCommandOptions,
  deps: FetchCommandDependencies = {},
): Promise<void> {
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const fetchFn = deps.fetchFn ?? fetch;

  const piped = await readListStdin(deps);
  const presetUrls = options.urls ?? [];
  const urls = mergeLists(deps, [...presetUrls, ...positionalUrls], piped, 'Fetch');
  if (!urls.length) {
    throw new AICliError(
      'validation',
      'At least one URL is required. Pass URLs positionally or pipe them in (one per line).',
    );
  }

  if (options.format && !FETCH_FORMATS.includes(options.format)) {
    throw new AICliError(
      'validation',
      `Invalid --format "${options.format}". Choose from: ${FETCH_FORMATS.join(', ')}.`,
    );
  }

  const sessionBinding = await resolveSessionBinding(options, env);
  const config = await readMarmotConfig(env);
  const { provider } = resolveWebVerbDefaults('fetch', config, {
    provider: options.provider,
  });
  assertProviderSupportsVerb('fetch', provider);
  assertProviderEnabled(provider, config);

  const adapter = getWebProviderAdapter(provider);
  if (!adapter.fetch) {
    throw new AICliError(
      'provider',
      `Adapter for "${provider}" declares fetch support but the method is missing.`,
    );
  }

  const { apiKey } = resolveProviderAuth(provider, config, env, {
    apiKey: options.apiKey,
  });
  const { retries, timeoutMs } = resolveRetryOptions({
    retries: options.retries,
    timeout: options.timeout,
  });
  const onRetry = makeRetryNotifier(stderr, provider, 'fetch', retries);
  const waitMs = parseWaitMs(options.wait);

  const input: WebFetchInput = {
    urls,
    format: options.format,
    renderJs: options.renderJs,
    country: options.country,
    premium: options.premium,
    waitMs,
    device: options.device,
    apiKey,
    fetchFn,
  };

  const flags: Record<string, string | number | boolean> = { url_count: urls.length };
  if (options.format) flags.format = options.format;
  if (options.renderJs) flags.render_js = true;
  if (options.country) flags.country = options.country;
  if (options.premium) flags.premium = true;
  if (typeof waitMs === 'number') flags.wait_ms = waitMs;
  if (options.device) flags.device = options.device;

  if (isDryRun(env)) {
    emitDryRun(
      {
        verb: 'fetch',
        provider,
        request: {
          url_count: urls.length,
          format: input.format,
          renderJs: Boolean(input.renderJs),
          country: input.country,
          premium: Boolean(input.premium),
          waitMs: input.waitMs,
          device: input.device,
        },
        retries,
        timeoutMs,
      },
      stdout,
    );
    return;
  }

  const { result, cached } = await withUsageLogging(
    config,
    {
      verb: 'fetch',
      provider,
      preset_id: options.preset_id,
      flags,
      flag_presence: {
        render_js: Boolean(options.renderJs),
        country: Boolean(options.country),
        premium: Boolean(options.premium),
      },
      session: sessionBinding?.name ?? null,
      sensitive: { urls },
    },
    async () => {
      const out = await withSpinner(
        `Fetching ${urls.length} URL${urls.length === 1 ? '' : 's'} with ${provider}…`,
        () =>
          withResponseCache({
            provider,
            verb: 'fetch',
            input,
            query: urls.join(','),
            config,
            env,
            noCache: options.cache === false,
            forceCache: options.cache === true,
            refresh: options.refresh,
            fetcher: () =>
              runWithRetries(
                (abortSignal) => adapter.fetch!({ ...input, abortSignal }),
                { retries, timeoutMs, onRetry },
              ),
          }),
        { stream: stderr, env },
      );
      return {
        result: out.response,
        cached: out.cached,
        quantity: { pages: out.response.data?.pages?.length ?? urls.length },
        cost: null,
      };
    },
    env,
  );
  const envelope = {
    ok: true as const,
    provider: result.provider,
    verb: 'fetch' as const,
    cached,
    data: options.raw ? null : result.data,
    raw: options.raw ? (result.raw ?? null) : null,
    timestamp: new Date().toISOString(),
  };
  await writeEnvelope(stdout, options.output, envelope, { quiet: options.quiet });
}

export function buildFetchCommand(deps: FetchCommandDependencies = {}): Command {
  return new Command('fetch')
    .description(
      'Fetch raw HTML from one or more URLs through a scraping-proxy provider (ScrapeOps, ScraperAPI, ScrapingBee, Zyte). Distinct from `scrape` (which returns processed markdown).',
    )
    .argument(
      '[urls...]',
      'One or more URLs to fetch. Falls back to stdin (newline-delimited URLs) when omitted; merges with stdin when both are provided.',
    )
    .option('--provider <slug>', 'Web provider: scrapeops, scraperapi, scrapingbee, zyte.')
    .option('--api-key <apiKey>', 'Provider API key override.')
    .option('--format <fmt>', 'Output format: html (default raw), markdown, text, next (extracts __NEXT_DATA__ JSON).')
    .option('--render-js', 'Run a headless browser to render JavaScript before returning HTML. Slower + more credits.')
    .option('--no-render-js', 'Disable JS rendering (overrides preset render-js: true).')
    .option('--country <code>', 'ISO-2 country code for geo-targeting the upstream proxy (us, gb, de…).')
    .option('--premium', 'Use residential / premium-tier proxies. Provider-specific cost multiplier.')
    .option('--no-premium', 'Disable premium proxies (overrides preset premium: true).')
    .option('--wait <ms>', 'Milliseconds to wait after page load. Only meaningful with --render-js.')
    .option('--device <type>', 'Device hint: desktop (default) or mobile.')
    .option('--raw', "Emit the provider's native response under `raw`.")
    .option('--no-raw', 'Disable raw envelope (overrides preset raw: true).')
    .option('--cache', 'Use the response cache (default; overrides a preset that sets cache: false).')
    .option('--no-cache', 'Bypass the response cache for this call (skip read and write).')
    .option('--refresh', 'Skip cache read but write the fresh response (overwrite any cached entry).')
    .option('--no-refresh', 'Disable refresh (overrides preset refresh: true).')
    .option('--retries <count>', 'Retry failed provider calls up to N times (default: 0).')
    .option('--timeout <seconds>', 'Per-attempt request timeout in seconds (default: 120).')
    .option('-o, --output <path>', 'Write the JSON envelope to a file instead of stdout.')
    .option('-q, --quiet', 'Suppress stdout (file output via -o is still written; stderr status is unaffected).')
    .option('--preset <name>', 'Apply a saved fetch preset as defaults (explicit flags still win). Shorthand: @name.')
    .option('--session <name>', 'Bind this call to a session so it appears in `marmot session show <name>` and filters by session in usage reports.')
    .action(async (urls: string[], options: FetchCommandOptions) => {
      const merged = await withPreset(options, 'fetch');
      await handleFetchCommand(urls, merged, deps);
    });
}
