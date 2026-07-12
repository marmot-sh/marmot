import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';

import { playAudioFile } from '@marmot-sh/core';
import { readMarmotConfig, resolveSpeechDefaults } from '@marmot-sh/core';
import {
  PROVIDER_API_KEY_ENV_VARS,
  type ProviderSlug,
} from '@marmot-sh/core';
import {
  assertProviderEnabled,
  resolveProviderAuth,
} from '@marmot-sh/core';
import {
  ensureProviderSpeechCache,
  forceRefreshProviderSpeechCache,
} from '@marmot-sh/core';
import { AICliError, toAICliError } from '@marmot-sh/core';
import { parseProviderOptions } from '../lib/provider-options.js';
import {
  readPromptFile,
  readStdin,
  type StdinReader,
} from '@marmot-sh/core';
import {
  DEFAULT_RETRY_BASE_DELAY_MS,
  isRetryableProviderError,
  runWithRetries,
} from '@marmot-sh/core';
import { withSpinner, type StatusStream } from '@marmot-sh/core';
import {
  renderSpeechB64EnvelopeJson,
  renderSpeechB64Output,
} from '@marmot-sh/core';
import { renderSpeechBinaryOutput } from '@marmot-sh/core';
import {
  renderSpeechFileEnvelopeJson,
  renderSpeechFileOutput,
} from '@marmot-sh/core';
import { writeLine, type OutputWriter } from '@marmot-sh/core';
import { resolveStdoutEmit } from '../lib/stdout-mode.js';
import {
  getProviderAdapter,
  type ProviderAdapter,
} from '../providers/index.js';
import {
  resolveSpeechRunInput,
  type ResolvedSpeechRunInput,
} from '@marmot-sh/core';
import type {
  NormalizedSpeechRunResult,
  ProviderSpeechResult,
} from '@marmot-sh/core';
import { keySource as resolveKeySource } from '@marmot-sh/core';
import { recordCall, resolveSessionBinding } from '../lib/session-binding.js';
import { categorizeError } from '../lib/usage-recorder.js';
import { ensureAutoConfig, formatNoProvidersHint } from '../lib/auto-config.js';
import { isDryRun, emitDryRun } from '../lib/dry-run.js';

export type SpeechRunCommandOptions = {
  provider?: string;
  model?: string;
  apiKey?: string;
  output?: string;
  quiet?: boolean;
  text?: string;
  promptFile?: string;
  voice?: string;
  format?: string;
  speed?: string | number;
  instructions?: string;
  binary?: boolean;
  b64?: boolean;
  json?: boolean;
  play?: boolean;
  wait?: boolean;
  retries?: string | number;
  timeout?: string | number;
  session?: string;
  preset?: string;
  preset_id?: string;
  providerOption?: string[];
};

type SpeechRunCommandDependencies = {
  env?: NodeJS.ProcessEnv;
  stdout?: OutputWriter;
  stderr?: StatusStream;
  stdin?: StdinReader;
  fetchFn?: typeof fetch;
  now?: () => Date;
  cwd?: string;
  resolveProvider?: (provider: ProviderSlug) => ProviderAdapter;
  sleep?: (milliseconds: number) => Promise<void>;
  retryBaseDelayMs?: number;
};

export type SpeechRunCommandOutcome = {
  result: ProviderSpeechResult;
  rendered: NormalizedSpeechRunResult | null;
  input: ResolvedSpeechRunInput;
  adapter: ProviderAdapter;
  timestamp: string;
};

const SPEECH_CAPABLE_HINT =
  'Try --provider openai, --provider openrouter, --provider vercel, or --provider cloudflare.';

export async function handleSpeechRunCommand(
  textParts: string[],
  options: SpeechRunCommandOptions,
  dependencies: SpeechRunCommandDependencies = {},
): Promise<SpeechRunCommandOutcome> {
  const env = dependencies.env ?? process.env;
  const sessionBinding = await resolveSessionBinding(options, env);
  const startedAtMs = Date.now();
  const stderr = dependencies.stderr ?? process.stderr;
  const resolveProvider = dependencies.resolveProvider ?? getProviderAdapter;
  // Preset-supplied `text` (concat rule in engine) prepends positional args.
  const positionalText = textParts.join(' ');
  const inlineText = options.text
    ? [options.text, positionalText].filter((s) => s.trim().length > 0).join('\n\n')
    : positionalText;

  const promptFile = options.promptFile
    ? await readPromptFile(options.promptFile)
    : undefined;
  const stdinContent = await readStdin(dependencies.stdin);

  const config = options.provider
    ? await readMarmotConfig(env)
    : await ensureAutoConfig('speech', { env, stderr: dependencies.stderr });
  let defaults: ReturnType<typeof resolveSpeechDefaults>;
  try {
    defaults = resolveSpeechDefaults(config, {
      provider: options.provider,
      model: options.model,
      voice: options.voice,
    });
  } catch (error) {
    if (error instanceof AICliError && error.category === 'validation' && !options.provider) {
      throw new AICliError('validation', formatNoProvidersHint('speech'));
    }
    throw error;
  }

  const input = resolveSpeechRunInput({
    provider: defaults.provider,
    model: defaults.model,
    apiKey: options.apiKey,
    outputPath: options.output,
    quiet: Boolean(options.quiet),
    promptFilePath: promptFile?.path,
    inlineText,
    promptFileContent: promptFile?.content,
    stdinContent: stdinContent ?? undefined,
    voice: defaults.voice,
    format: options.format,
    speed: options.speed,
    instructions: options.instructions,
    binary: Boolean(options.binary),
    b64: Boolean(options.b64),
    json: Boolean(options.json),
    play: Boolean(options.play),
    wait: Boolean(options.wait),
    retries: options.retries,
    timeoutSeconds: options.timeout,
  });

  const adapter = resolveProvider(input.provider);

  if (!adapter.capabilities.speech || !adapter.generateSpeech) {
    throw new AICliError(
      'validation',
      `${adapter.name} does not support speech generation. ${SPEECH_CAPABLE_HINT}`,
    );
  }

  assertProviderEnabled(input.provider, config);
  const { apiKey, apiSecret } = resolveProviderAuth(input.provider, config, env, {
    apiKey: input.apiKey,
  });
  const cloudflareAccountId = input.provider === 'cloudflare' ? apiSecret : undefined;

  if (adapter.requiresApiKey && !apiKey) {
    const envVar = PROVIDER_API_KEY_ENV_VARS[input.provider];
    throw new AICliError(
      'auth',
      `${adapter.name} requires --api-key or ${envVar}.`,
    );
  }
  if (input.provider === 'cloudflare' && !cloudflareAccountId) {
    throw new AICliError(
      'auth',
      'Cloudflare Workers AI requires CLOUDFLARE_ACCOUNT_ID.',
    );
  }

  const model = input.model ?? adapter.defaultSpeechModel;
  if (!model) {
    throw new AICliError(
      'validation',
      `${adapter.name} has no default speech model configured. Pass --model.`,
    );
  }

  // OpenAI/Vercel/Cloudflare speech model lists are hardcoded curated sets;
  // OpenRouter's is live-fetched and cached (24h TTL) since its catalog
  // (and each model's supported voices) changes independently of a release.
  // We don't pre-validate the model id here either way -- the provider API
  // rejects an invalid one with a clean error -- but OpenRouter needs a
  // voice up front (see below), so its cache gets consulted regardless.

  // OpenRouter requires a voice for most models and mishandles an invalid
  // one as an opaque 500, so when the caller didn't supply one (no --voice,
  // no config default, no preset), fall back to the model's first catalog
  // voice instead of leaving it unset. Look the model up in the cached
  // speech catalog, forcing a live refresh if it's missing there (e.g. a
  // model added after the cache was last populated).
  if (input.provider === 'openrouter' && !input.voice && adapter.refreshSpeechModels) {
    const cacheInput = { provider: input.provider, adapter, apiKey, env, fetchFn: dependencies.fetchFn, now: dependencies.now };
    let speechCache = (await ensureProviderSpeechCache(cacheInput)).cache;
    let cachedModel = speechCache.models.find((m) => m.id === model);
    if (!cachedModel) {
      speechCache = (await forceRefreshProviderSpeechCache(cacheInput)).cache;
      cachedModel = speechCache.models.find((m) => m.id === model);
    }
    const autoVoice = cachedModel?.voices[0];
    if (!autoVoice) {
      throw new AICliError(
        'validation',
        `OpenRouter model "${model}" has no known voice. Pass --voice, or run "marmot setup" to pick one.`,
      );
    }
    input.voice = autoVoice;
  }

  // Privacy-safe usage extras computed before the call so the error path
  // logs the same shape as the success path.
  const speakFlags: Record<string, string | number | boolean> = {};
  if (input.voice) speakFlags.voice = input.voice;
  if (input.format) speakFlags.format = input.format;
  if (typeof input.speed === 'number') speakFlags.speed = input.speed;
  const speakPresence = { text: true, instructions: Boolean(input.instructions) };
  const speakSensitive = {
    prompt: input.text,
    ...(input.instructions ? { flags: { instructions: input.instructions } } : {}),
  };

  if (isDryRun(env)) {
    const stdout = dependencies.stdout ?? process.stdout;
    emitDryRun(
      {
        verb: 'speak',
        provider: input.provider,
        model,
        request: {
          prompt_chars: input.text.length,
          instructions: Boolean(input.instructions),
          voice: input.voice,
          format: input.format,
          speed: input.speed,
        },
        retries: input.retries,
        timeoutMs: input.timeoutMs,
      },
      stdout,
    );
    const now = dependencies.now ?? (() => new Date());
    return {
      result: {
        provider: input.provider,
        model,
        audio: { data: new Uint8Array(), mimeType: `audio/${input.format ?? 'mp3'}` },
        voice: input.voice,
        usage: { inputTokens: null, outputTokens: null, totalTokens: null },
      },
      rendered: null,
      input,
      adapter,
      timestamp: now().toISOString(),
    };
  }

  let result;
  try {
    result = await withSpinner(
      `Generating ${adapter.name} speech…`,
      () =>
        runWithRetries(
          (abortSignal) =>
            adapter.generateSpeech!({
              model,
              text: input.text,
              voice: input.voice,
              format: input.format,
              speed: input.speed,
              instructions: input.instructions,
              providerOptions: parseProviderOptions(options.providerOption),
              apiKey,
              cloudflareAccountId,
              fetchFn: dependencies.fetchFn,
              abortSignal,
            }),
          {
            retries: input.retries,
            timeoutMs: input.timeoutMs,
            baseDelayMs:
              dependencies.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS,
            shouldRetry: isRetryableProviderError,
            sleep: dependencies.sleep,
          },
        ),
      { stream: stderr, env },
    ).catch((error) => {
      throw toAICliError(
        error,
        'provider',
        `${adapter.name} speech generation failed for model "${model}".`,
      );
    });
  } catch (error) {
    await recordCall(
      sessionBinding,
      {
        verb: 'speak',
        provider: input.provider,
        model,
        preset_id: options.preset_id,
        startedAtMs,
        finishedAtMs: Date.now(),
        input: { prompt_chars: input.text.length },
        keySource: resolveKeySource(
          apiKey,
          [PROVIDER_API_KEY_ENV_VARS[input.provider]].filter((v): v is string => v !== null),
          env,
        ),
        prompt: input.text,
        exit: 'error',
        errorCategory: categorizeError(error),
      },
      {
        flags: speakFlags,
        flag_presence: speakPresence,
        cost: null,
        sensitive: speakSensitive,
      },
      config,
      env,
    );
    throw error;
  }

  const stdout = dependencies.stdout ?? process.stdout;
  const now = dependencies.now ?? (() => new Date());

  // TTY-aware default: when no explicit output flag is set, play if interactive,
  // emit binary if piped/redirected. This matches user intuition — typing
  // `marmot speak "hi"` in a terminal speaks; piping it gives bytes.
  const noExplicitOutput =
    !input.binary
    && !input.b64
    && !input.json
    && !input.play
    && !input.outputPath;
  const stdoutIsTTY = Boolean(stdout.isTTY);
  const autoPlay = noExplicitOutput && stdoutIsTTY;
  const autoBinary = noExplicitOutput && !stdoutIsTTY;

  // Explicit --play: play AND emit bytes downstream when piped. On a TTY there
  // is nothing downstream, so just play. This lets the user fan out audio with
  // a single flag instead of needing `tee >(afplay -)` shell tricks.
  const explicitPlayWithDownstream = input.play && !stdoutIsTTY;

  let rendered: NormalizedSpeechRunResult | null = null;

  const emitToStdout = resolveStdoutEmit({
    outputPath: input.outputPath,
    quiet: input.quiet,
    stream: stdout as NodeJS.WriteStream,
  });

  if (input.binary || autoBinary) {
    if (!input.quiet) {
      renderSpeechBinaryOutput(result, stdout as unknown as { write: (chunk: Uint8Array) => boolean });
    }
  } else if (input.b64) {
    rendered = renderSpeechB64Output({
      result,
      formatHint: input.format,
      now,
    });
    if (emitToStdout) writeLine(stdout, renderSpeechB64EnvelopeJson(rendered));
  } else {
    // For --play (or auto-TTY-play) without explicit -o, write to a temp file
    // and clean up after playback.
    const shouldPlay = input.play || autoPlay;
    const ephemeral = shouldPlay && !input.outputPath;
    const tempPath = ephemeral
      ? join(tmpdir(), `marmot-speak-${Date.now()}.${input.format ?? 'mp3'}`)
      : undefined;

    rendered = await renderSpeechFileOutput({
      result,
      formatHint: input.format,
      outputPath: input.outputPath ?? tempPath,
      provider: input.provider,
      cwd: dependencies.cwd,
      now,
    });

    if (shouldPlay && rendered.audio.path) {
      // Auto-play (TTY default) blocks like --play --wait so the user actually
      // hears it before the prompt comes back. Explicit --play without --wait
      // keeps the previous detach-and-return behavior.
      const blockUntilDone = input.wait || autoPlay;
      if (blockUntilDone) {
        try {
          await playAudioFile(rendered.audio.path, { background: false });
        } finally {
          if (ephemeral) {
            await rm(rendered.audio.path, { force: true });
          }
        }
      } else {
        await playAudioFile(rendered.audio.path, {
          background: true,
          cleanupAfter: ephemeral ? rendered.audio.path : undefined,
        });
      }
    }

    if (!ephemeral && emitToStdout) {
      if (input.json) {
        writeLine(stdout, renderSpeechFileEnvelopeJson(rendered));
      } else if (rendered.audio.path) {
        // Default: print just the file path — pipe-friendly.
        writeLine(stdout, rendered.audio.path);
      }
    }
  }

  // --play piped to a non-TTY: also emit bytes downstream so chains like
  // `marmot speak --play | marmot transcribe` both play and continue.
  if (explicitPlayWithDownstream && !input.binary && !input.b64) {
    renderSpeechBinaryOutput(result, stdout as unknown as { write: (chunk: Uint8Array) => boolean });
  }

  // speakFlags / speakPresence / speakSensitive computed before the
  // adapter call so the error path logs the same metadata.

  await recordCall(
    sessionBinding,
    {
      verb: 'speak',
      provider: input.provider,
      model,
      preset_id: options.preset_id,
      startedAtMs,
      finishedAtMs: Date.now(),
      input: { prompt_chars: input.text.length },
      tokens: undefined,
      keySource: resolveKeySource(
        apiKey,
        [PROVIDER_API_KEY_ENV_VARS[input.provider]].filter((v): v is string => v !== null),
        env,
      ),
      prompt: input.text,
      exit: 'ok',
    },
    {
      flags: speakFlags,
      flag_presence: speakPresence,
      cost: null,
      sensitive: speakSensitive,
    },
    config,
    env,
  );

  return {
    result,
    rendered,
    input,
    adapter,
    timestamp: now().toISOString(),
  };
}
