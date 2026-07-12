import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { handleSpeechRunCommand } from '../src/commands/run-speak.js';
import type { ProviderAdapter } from '../src/providers/index.js';

function makeStream(isTTY: boolean) {
  const buffer: string[] = [];
  return {
    isTTY,
    write(chunk: string | Buffer) {
      buffer.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      return true;
    },
    get text() {
      return buffer.join('');
    },
  };
}

function openRouterAdapterFixture(
  overrides: Partial<ProviderAdapter> = {},
): ProviderAdapter {
  return {
    slug: 'openrouter',
    name: 'OpenRouter',
    defaultModel: 'openrouter/default',
    defaultSpeechModel: 'zyphra/zonos-v0.1-transformer',
    requiresApiKey: true,
    capabilities: { text: true, image: false, speech: true, transcription: false },
    generate: vi.fn(),
    generateObject: vi.fn(),
    stream: vi.fn(),
    refreshModels: vi.fn(),
    generateSpeech: vi.fn(async ({ model, voice }) => ({
      provider: 'openrouter' as const,
      model,
      voice,
      audio: { data: new Uint8Array([0x49, 0x44, 0x33]), mimeType: 'audio/mpeg' },
      usage: { inputTokens: null, outputTokens: null, totalTokens: null },
    })),
    refreshSpeechModels: vi.fn(async () => ({
      version: 1 as const,
      provider: 'openrouter' as const,
      defaultModel: 'zyphra/zonos-v0.1-transformer',
      fetchedAt: new Date().toISOString(),
      models: [
        {
          id: 'zyphra/zonos-v0.1-transformer',
          name: 'Zonos v0.1 Transformer',
          voices: ['american_female', 'american_male'],
          metadata: {},
        },
      ],
    })),
    ...overrides,
  };
}

describe('handleSpeechRunCommand — OpenRouter voice auto-resolution', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
    vi.clearAllMocks();
  });

  async function fixture() {
    const tempDir = await mkdtemp(join(tmpdir(), 'marmot-speak-cmd-'));
    tempDirs.push(tempDir);
    return { env: { MARMOT_HOME: join(tempDir, '.marmot') } };
  }

  it('defaults to the model\'s first cached voice when none is supplied', async () => {
    const { env } = await fixture();
    const adapter = openRouterAdapterFixture();
    const outcome = await handleSpeechRunCommand(
      ['hello world'],
      { provider: 'openrouter', model: 'zyphra/zonos-v0.1-transformer' },
      {
        env: { ...env, OPENROUTER_API_KEY: 'sk-or-test' },
        stdout: makeStream(false),
        stderr: makeStream(false),
        cwd: env.MARMOT_HOME,
        resolveProvider: () => adapter,
      },
    );

    expect(adapter.generateSpeech).toHaveBeenCalledWith(
      expect.objectContaining({ voice: 'american_female' }),
    );
    expect(outcome.input.voice).toBe('american_female');
  });

  it('force-refreshes the cache when the model is missing from it', async () => {
    const { env } = await fixture();
    let call = 0;
    const adapter = openRouterAdapterFixture({
      refreshSpeechModels: vi.fn(async () => {
        call += 1;
        return {
          version: 1 as const,
          provider: 'openrouter' as const,
          defaultModel: 'zyphra/zonos-v0.1-transformer',
          fetchedAt: new Date().toISOString(),
          models:
            call === 1
              ? [
                  {
                    id: 'some/other-model',
                    name: 'Other Model',
                    voices: ['x'],
                    metadata: {},
                  },
                ]
              : [
                  {
                    id: 'zyphra/zonos-v0.1-transformer',
                    name: 'Zonos v0.1 Transformer',
                    voices: ['british_male'],
                    metadata: {},
                  },
                ],
        };
      }),
    });

    const outcome = await handleSpeechRunCommand(
      ['hello world'],
      { provider: 'openrouter', model: 'zyphra/zonos-v0.1-transformer' },
      {
        env: { ...env, OPENROUTER_API_KEY: 'sk-or-test' },
        stdout: makeStream(false),
        stderr: makeStream(false),
        cwd: env.MARMOT_HOME,
        resolveProvider: () => adapter,
      },
    );

    expect(adapter.refreshSpeechModels).toHaveBeenCalledTimes(2);
    expect(outcome.input.voice).toBe('british_male');
  });

  it('errors with a clear message when the model has no known voices', async () => {
    const { env } = await fixture();
    const adapter = openRouterAdapterFixture({
      refreshSpeechModels: vi.fn(async () => ({
        version: 1 as const,
        provider: 'openrouter' as const,
        defaultModel: 'zyphra/zonos-v0.1-transformer',
        fetchedAt: new Date().toISOString(),
        models: [
          {
            id: 'zyphra/zonos-v0.1-transformer',
            name: 'Zonos v0.1 Transformer',
            voices: [],
            metadata: {},
          },
        ],
      })),
    });

    await expect(
      handleSpeechRunCommand(
        ['hello world'],
        { provider: 'openrouter', model: 'zyphra/zonos-v0.1-transformer' },
        {
          env: { ...env, OPENROUTER_API_KEY: 'sk-or-test' },
          stdout: makeStream(false),
          stderr: makeStream(false),
          cwd: env.MARMOT_HOME,
          resolveProvider: () => adapter,
        },
      ),
    ).rejects.toThrowError(/has no known voice.*--voice.*marmot setup/s);
    expect(adapter.generateSpeech).not.toHaveBeenCalled();
  });

  it('does not query the cache when --voice is explicitly given', async () => {
    const { env } = await fixture();
    const adapter = openRouterAdapterFixture();
    const outcome = await handleSpeechRunCommand(
      ['hello world'],
      { provider: 'openrouter', model: 'zyphra/zonos-v0.1-transformer', voice: 'random' },
      {
        env: { ...env, OPENROUTER_API_KEY: 'sk-or-test' },
        stdout: makeStream(false),
        stderr: makeStream(false),
        cwd: env.MARMOT_HOME,
        resolveProvider: () => adapter,
      },
    );

    expect(adapter.refreshSpeechModels).not.toHaveBeenCalled();
    expect(outcome.input.voice).toBe('random');
  });

  it('does not auto-resolve or hard-fail for non-openrouter providers without a voice', async () => {
    const { env } = await fixture();
    const adapter: ProviderAdapter = {
      slug: 'openai',
      name: 'OpenAI',
      defaultModel: 'gpt-4o-mini',
      defaultSpeechModel: 'gpt-4o-mini-tts',
      requiresApiKey: true,
      capabilities: { text: true, image: false, speech: true, transcription: false },
      generate: vi.fn(),
      generateObject: vi.fn(),
      stream: vi.fn(),
      refreshModels: vi.fn(),
      generateSpeech: vi.fn(async ({ model, voice }) => ({
        provider: 'openai' as const,
        model,
        voice,
        audio: { data: new Uint8Array([1, 2, 3]), mimeType: 'audio/mpeg' },
        usage: { inputTokens: null, outputTokens: null, totalTokens: null },
      })),
      refreshSpeechModels: vi.fn(),
    };

    const outcome = await handleSpeechRunCommand(
      ['hello world'],
      { provider: 'openai' },
      {
        env: { ...env, OPENAI_API_KEY: 'sk-test' },
        stdout: makeStream(false),
        stderr: makeStream(false),
        cwd: env.MARMOT_HOME,
        resolveProvider: () => adapter,
      },
    );

    expect(adapter.refreshSpeechModels).not.toHaveBeenCalled();
    expect(outcome.input.voice).toBeUndefined();
  });
});
