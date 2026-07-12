# marmot AI verbs

Five verbs cover text, image, speech, transcription, and video: `run`, `image`, `speak`, `transcribe`, `video`. Plain text or file paths on stdout by default. Status on stderr. AI verbs do **not** use the response cache (caching applies to web/data verbs only).

**First-run auto-config:** if no default is set for an AI verb, marmot detects available API keys in the env and auto-configures one in this order: `ollama` (local, no key) → `openrouter` → `vercel` → `cloudflare` → `openai` → `anthropic` (image/speech/transcription skip ollama and anthropic; video only routes through openrouter and vercel). The choice is persisted to `~/.marmot/config.json` so subsequent calls are fast. Override with `marmot setup`, `marmot config set`, or `--provider`.

## Provider matrix

| Provider | `run` | `image` | `speak` | `transcribe` | `video` | API key env | Extra env |
| --- | :-: | :-: | :-: | :-: | :-: | --- | --- |
| openrouter | yes | yes | yes | yes | yes | `OPENROUTER_API_KEY` | — |
| anthropic | yes | — | — | — | — | `ANTHROPIC_API_KEY` | — |
| openai | yes | yes | yes | yes | — | `OPENAI_API_KEY` | — |
| vercel | yes | yes | yes | yes | yes | `AI_GATEWAY_API_KEY` | — |
| cloudflare | yes | yes | yes | yes | — | `CLOUDFLARE_API_TOKEN` | `CLOUDFLARE_ACCOUNT_ID` |
| ollama | yes | — | — | — | — | (none) | `OLLAMA_HOST` |

### Default models

| Provider | text | image | speech | STT | video |
| --- | --- | --- | --- | --- | --- |
| openrouter | `openai/gpt-oss-120b` | `google/gemini-2.5-flash-image` | `openai/gpt-4o-mini-tts-2025-12-15` | `openai/gpt-4o-transcribe` | `google/veo-3.1-lite` |
| anthropic | `claude-sonnet-4-6` | — | — | — | — |
| openai | `gpt-4o-mini` | `gpt-image-1` | `tts-1` | `whisper-1` | — |
| vercel | `anthropic/claude-sonnet-4.6` | `openai/dall-e-3` | `openai/tts-1` | `openai/whisper-1` | `google/veo-3.1-lite` |
| cloudflare | `@cf/meta/llama-3.1-8b-instruct` | `@cf/black-forest-labs/flux-1-schnell` | `@cf/myshell-ai/melotts` | `@cf/openai/whisper-large-v3-turbo` | — |
| ollama | `qwen3:4b` | — | — | — | — |

First-run auto-config picks the first ready provider from the env: `ollama` (local, no key) → `openrouter` → `vercel` → `cloudflare` → `openai` → `anthropic` for `text`; image/speech/transcription skip `ollama` and `anthropic`; video only walks `openrouter` → `vercel`. OpenRouter is the first cloud option (and the most common default). Override with `marmot setup`, `marmot config set`, or `--provider`.

## `run` (text)

Default verb. `marmot "..."` is sugar for `marmot run "..."`. Plain text on stdout.

### Prompt sources

Concatenated, joined by blank lines, in this order: preset `prompt` field (when `--preset`/`@<name>` is in use), positional args, `--prompt-file`, piped stdin (when not a TTY). Stdin can instead carry image bytes (`--image -`) or file bytes (`--file -`) — only one binary stdin role at a time.

**A system prompt alone is sufficient** (0.10.0+). Any of (positional, `--prompt-file`, piped stdin, `--system`, `--system-file`, preset `system`) satisfies the requirement. This enables the preset-as-task pattern where the preset's `system` carries the full instruction and the user only supplies an attachment: `marmot @pdf-to-md --file ./doc.pdf -o out.md`. Attachments alone do **not** satisfy — there must be at least one prompt for the model to act on. (`image` and `video` keep the strict rule: prompt required, since for generative image/video the prompt IS the description.)

### Flags

| Flag | Purpose |
| --- | --- |
| `--provider <slug>` | Override default provider. |
| `--model <id>` | Model id. Validated against the cached model list. |
| `--api-key <key>` | Override env-var key. |
| `--system <text>` | Inline system prompt. |
| `--system-file <path>` | System prompt from file. |
| `-p, --prompt-file <path>` | User prompt from file. |
| `--image <path>` | Image input. Repeatable. `-` reads stdin bytes. |
| `--image-mime <mime>` | Override sniffed mime for `--image -`. |
| `--file <path>` | Document/PDF input. Repeatable. `-` reads stdin bytes. |
| `--file-mime <mime>` | Override sniffed mime for `--file -`. |
| `--schema <json>` | Inline JSON Schema. Switches to object mode. |
| `--schema-file <path>` | JSON Schema from file. |
| `--schema-module <path>` | Local module exporting a Zod schema (default export or `schema`). **Trusted-code only:** the module is executed with full Node privileges — do not point it at code you didn't write or audit. |
| `--stream` / `--no-stream` | Stream tokens. Forces text mode. `--no-stream` overrides a preset's `stream: true`. |
| `--json` / `--no-json` | Emit structured envelope. `--no-json` overrides a preset's `json: true`. |
| `--text` / `--no-text` | Plain text. Kept for back-compat (now the default). `--no-text` overrides a preset's `text: true`. |
| `--temperature <n>` | Sampling temperature. Provider-specific range, typically 0–2. |
| `--max-tokens <n>` | Hard cap on completion tokens. |
| `--top-p <n>` | Top-p / nucleus sampling, 0–1. |
| `--seed <n>` | Reproducibility seed (provider-specific). |
| `--stop <text>` | Stop sequence. Repeatable. |
| `--reasoning <effort>` | Thinking/reasoning effort: `low`, `medium`, `high`. Maps to Anthropic thinking budget, OpenAI `reasoning_effort`, OpenRouter `reasoning.effort`. |
| `--provider-option <key=value>` | Generic passthrough. Repeatable. Lands in `providerOptions[<provider>]` for niche params not covered by a dedicated flag. |
| `-o, --output <path>` | Write rendered output to file. With `-o` set on a TTY, stdout stays silent (0.10.0+); when piped, also emits to the pipe. |
| `-q, --quiet` | Suppress stdout. File output via `-o` is still written; stderr status is unaffected. Available on every AI verb (0.10.0+). |
| `--retries <n>` | Retry attempts on retryable provider errors. |
| `--timeout <seconds>` | Per-attempt timeout. |
| `--session <name>` | Bind call to a session for logging/chat history. |

### Behavior

- Default output: plain text on stdout, no envelope.
- `--stream` implies text and writes incrementally; envelope flags ignored.
- `--schema*` switches to object mode. Result envelope contains `output` (parsed) instead of `text`. Object mode rejects `--stream` and `--text`.
- Multimodal (`--image`, `--file`) is best-effort: non-vision/non-document models return a provider error.
- Model id is validated against a 24h cache; refresh with `marmot ai cache refresh <provider>`.

### Examples

```bash
marmot 'haiku about caching'
git diff | marmot --stream 'commit message under 60 chars' | pbcopy
marmot --provider anthropic --file ./paper.pdf 'summarize'
marmot --provider openai --model gpt-4o --image ./before.png --image ./after.png 'what changed?'
marmot --schema-file ./entities.json 'extract entities' < article.txt | jq .output
```

### Presets (text mode)

A `text`-mode preset can store any of `run`'s flags plus the positional prompt. When merged at runtime:

- **Concat** (`\n\n` join): `system`, `prompt`, `promptFile` (file contents).
- **List append**: `file`, `image`, `stop`.
- **Scalar replace**: everything else (`provider`, `model`, `temperature`, etc.; `providerOption` is list-shaped but stays scalar by design).
- **Boolean override**: pass `--no-stream` / `--no-text` / `--no-json` at runtime to flip a preset's `true` to `false`.

`apiKey`, `preset`, and stdin-only modifiers (`fileMime`, `imageMime`, `textStdin`) are rejected at preset parse time.

```bash
marmot preset create code-review --mode text \
  --provider anthropic --model claude-sonnet-4-6 \
  --system 'You are a senior engineer reviewing code.'

marmot @code-review --file ./auth.ts 'flag any subtle bugs'
marmot @code-review --no-stream --json 'one-line summary'   # disable preset stream/text
```

## `image`

```bash
marmot image <prompt> [flags…]
```

Providers: `openai`, `openrouter`, `vercel`, `cloudflare`.

### Flags

| Flag | Purpose |
| --- | --- |
| `--provider <slug>` | Image-capable provider. |
| `--model <id>` | Image model. Defaults per provider. |
| `--api-key <key>` | Override env key. |
| `-o, --output <path>` | Output path. `{i}` template expands per image (e.g. `./out-{i}.png`). With `-o` set on a TTY, the path-print on stdout is suppressed (0.10.0+). |
| `-q, --quiet` | Suppress stdout (file output via `-o` is still written; stderr unaffected). 0.10.0+. |
| `-p, --prompt-file <path>` | Prompt from file. |
| `--n <count>` | Image count, 1–10. Default 1. |
| `--size <WxH>` | Provider-specific. |
| `--quality <level>` | Provider-specific (`hd`, `low`/`medium`/`high`, etc). |
| `--style <style>` | Provider-specific (`vivid`/`natural`, etc). |
| `--seed <n>` | Reproducibility seed. Cloudflare and some Vercel models. |
| `--negative <prompt>` | Negative prompt. Cloudflare. |
| `--provider-option <key=value>` | Generic passthrough. Repeatable. For niche image params (gpt-image-1 `background`/`output_format`/`moderation`, etc.). |
| `--binary` | Force raw bytes to stdout. Requires `--n 1`. |
| `--b64` | JSON envelope with inline base64. No file written. |
| `--json` | JSON envelope on stdout (still writes the file). |
| `--retries <n>` | Retry attempts. |
| `--timeout <seconds>` | Per-attempt timeout. |
| `--session <name>` | Session binding. |

### TTY-aware default

| Invocation | Output |
| --- | --- |
| `marmot image '...'` (TTY) | Auto-named file in CWD; prints path on stdout. |
| `marmot image '...' > f.png` | Raw bytes to stdout. Auto, only when `--n 1`. |
| `marmot image '...' \| imgcat` | Raw bytes to stdout. |
| `marmot image '...' -o cat.png` | Writes `cat.png`; prints path. |
| `marmot image '...' --n 4 -o './out-{i}.png'` | Writes 4 files; prints one path per line. |
| `marmot image '...' --binary` | Forces raw bytes (n=1 only). |
| `marmot image '...' --b64` | Envelope with inline base64. |
| `marmot image '...' --json` | Writes file, emits envelope. |

### Examples

```bash
marmot image 'a marmot in space' > marmot.png
marmot image 'a marmot in space' -o ./out.png
marmot image 'a marmot in space' --n 4 -o './out-{i}.png'
marmot image 'fox at dusk' --provider cloudflare --seed 42 --negative 'blurry'
marmot image 'a marmot in space' | imgcat
```

### Presets (image mode)

`prompt`, `promptFile`, `size`, `quality`, `style`, `negative`, `seed`, `n`, `providerOption`, `output`, `binary`, `b64`, `json`, `preview`, `retries`, `timeout`, `session`. Preset `prompt` concatenates with runtime positional. New runtime negations: `--no-binary`, `--no-b64`, `--no-json`, `--preview`/`--no-preview`.

## `speak`

```bash
marmot speak <text> [flags…]
```

Providers: `openai`, `openrouter`, `vercel`, `cloudflare`.

### Flags

| Flag | Purpose |
| --- | --- |
| `--provider <slug>` | Speech-capable provider. |
| `--model <id>` | TTS model. |
| `--api-key <key>` | Override env key. |
| `--voice <name>` | Voice id, provider-specific. If omitted for `openrouter`, marmot auto-picks the model's first catalog voice. |
| `--format <fmt>` | `mp3` (default), `wav`, `flac`, `aac`, `opus`. |
| `--speed <n>` | Playback speed 0.25–4.0. OpenAI only. |
| `--instructions <text>` | Steering for steerable voices (e.g. `gpt-4o-mini-tts`). |
| `--provider-option <key=value>` | Generic passthrough. Repeatable. For niche TTS params. |
| `-o, --output <path>` | Output path. With `-o` set on a TTY, the path-print on stdout is suppressed (0.10.0+); auto-playback still happens unless `--quiet`. |
| `-q, --quiet` | Suppress stdout (file output via `-o` is still written; stderr unaffected). 0.10.0+. |
| `-p, --prompt-file <path>` | Read text from file. |
| `--play` | Play through speakers. When piped, also emits bytes downstream. |
| `--wait` | With `--play`, block until playback ends. |
| `--binary` | Force raw audio bytes to stdout. |
| `--b64` | Envelope with inline base64. |
| `--json` | Envelope on stdout (instead of just the path). |
| `--retries <n>` | Retry attempts. |
| `--timeout <seconds>` | Per-attempt timeout. |
| `--session <name>` | Session binding. |

### TTY-aware default

| Invocation | Output |
| --- | --- |
| `marmot speak '...'` (TTY) | Plays in foreground from a temp file, deletes after. |
| `marmot speak '...' > out.mp3` | Raw bytes to stdout. |
| `marmot speak '...' \| mpv -` | Raw bytes to stdout. |
| `marmot speak '...' -o hi.mp3` | Writes `hi.mp3`; prints path. |
| `marmot speak '...' --play` | Plays. When piped, also emits bytes downstream. |
| `marmot speak '...' --binary` | Raw bytes regardless of TTY. |
| `marmot speak '...' --b64` | Envelope with base64. |
| `marmot speak '...' --json` | Writes file, emits envelope. |

### Examples

```bash
marmot speak 'hello from marmot'
marmot speak 'welcome' --voice nova -o ./hello.mp3
marmot speak 'hola mundo' --provider cloudflare --model @cf/myshell-ai/melotts
marmot speak 'welcome aboard' --model gpt-4o-mini-tts --voice ash \
  --instructions 'cheerful, slow, slightly British'
marmot speak 'hello' --play | marmot transcribe
```

### Presets (speech mode)

`text` (positional), `promptFile`, `voice`, `format`, `speed`, `instructions`, `providerOption`, `output`, `binary`, `b64`, `json`, `play`, `wait`, `retries`, `timeout`, `session`. Preset `text` concatenates with runtime positional. New runtime negations: `--no-binary`, `--no-b64`, `--no-json`, `--no-play`, `--no-wait`.

## `transcribe`

```bash
marmot transcribe <audio> [flags…]
```

Providers: `openai`, `openrouter`, `vercel`, `cloudflare`. Audio source priority: positional path, preset `audio` field, piped binary stdin. At least one is required. The legacy `-i, --input` flag was removed in 0.7.0.

### Flags

| Flag | Purpose |
| --- | --- |
| `--provider <slug>` | Transcription-capable provider. |
| `--model <id>` | STT model. |
| `--api-key <key>` | Override env key. |
| `-o, --output <path>` | Write rendered output to file. With `-o` set on a TTY, stdout stays silent (0.10.0+); when piped, also emits to the pipe. |
| `-q, --quiet` | Suppress stdout (file output via `-o` is still written; stderr unaffected). 0.10.0+. |
| `--language <code>` | ISO-639-1 hint (e.g. `en`, `es`). |
| `--prompt <text>` | Bias prompt to guide transcription (names, jargon). **Concatenates** with a preset's `prompt` field when both are set. |
| `--format <fmt>` | `text` (default), `json`, `srt`, `vtt`, `verbose-json`. |
| `--provider-option <key=value>` | Generic passthrough. Repeatable. For niche STT params (`timestamp_granularities`, etc.). |
| `--text` / `--no-text` | Plain text. Kept for back-compat (now the default). `--no-text` overrides preset `text: true`. |
| `--json` / `--no-json` | Alias for `--format json`. |
| `--retries <n>` | Retry attempts. |
| `--timeout <seconds>` | Per-attempt timeout. |
| `--session <name>` | Session binding. |

`verbose-json` returns the envelope plus raw provider response (segments, timing). `--segments` is **not** an actual flag; segment data lives inside `verbose-json`.

### Examples

```bash
marmot transcribe ./meeting.mp3
marmot transcribe ./meeting.mp3 --json
marmot transcribe ./meeting.mp3 --format srt -o ./meeting.srt
cat ./meeting.mp3 | marmot transcribe
marmot transcribe ./call.mp3 --prompt 'technical interview, names: Ada, Linus'
marmot transcribe ./meeting.mp3 --provider cloudflare \
  --model @cf/openai/whisper-large-v3-turbo --language en
```

## `video`

Generate a short video clip from a text prompt. Async (1–5 min); marmot polls internally.

```bash
marmot video <prompt> [--model id] [--aspect 16:9|9:16|1:1] [--resolution 720p|1080p|4k]
                      [--duration <seconds>] [--audio | --no-audio] [--image <path>]
                      [--n <count>] [--seed <int>] [-o <path>]
                      [--provider openrouter|vercel] [--api-key <key>]
                      [--retries <n>] [--timeout <seconds>] [--binary | --b64 | --json]

# Or pipe image bytes in for first-frame conditioning:
<image bytes> | marmot video <prompt>
```

Default: 4-second 720p no-audio clip via `google/veo-3.1-lite` (~$0.03/sec, ~$0.12/clip). `--audio` opts into synced audio (more expensive). `--image` is repeatable up to 2 paths: position 1 = first-frame conditioning, position 2 = last-frame for models that support it (Veo, Kling, Seedance, Wan). A piped image on stdin is auto-detected and slotted into position 1 (so `marmot image '...' | marmot video 'animate this'` works); the cap of 2 still applies, with stdin counting toward it.

Only `openrouter` and `vercel` route video. `--provider openai|anthropic|cloudflare|ollama` errors with a clear message; for Sora use `--provider openrouter --model openai/sora-2-pro`.

Output: same TTY-aware shape as `image`/`speak` — auto-named MP4 in CWD on a TTY, raw bytes on a piped stdout, `-o` for explicit path. With `-o` set on a TTY, the path-print on stdout is suppressed (0.10.0+). `-q, --quiet` forces full stdout silence (file still written) on any verb in this group.

```bash
marmot video 'a small wooden boat sailing at sunset'
marmot video 'a hummingbird in slow motion' --aspect 9:16 --duration 6 --audio
marmot video 'morph between these images' --image ./start.jpg --image ./end.jpg
marmot video 'cinematic timelapse' --model openai/sora-2-pro
marmot video 'cheap test clip' --model minimax/hailuo-2.3
marmot 'write a vivid one-line video prompt' | marmot video
marmot image 'a marmot waving' | marmot video 'gentle waving, slight breeze'
```

### Presets (transcription / video modes)

**Transcription:** `audio` (positional), `language`, `format`, `prompt` (concat), `providerOption`, `output`, `text`, `json`, `retries`, `timeout`, `session`. New runtime negations: `--no-text`, `--no-json`. Note: `transcribe --prompt` switches replace → concatenate when also set in a preset (Breaking, 0.7.0).

**Video:** `prompt`, `promptFile`, `image` (list), `aspect`, `resolution`, `duration`, `fps`, `audio`, `n`, `seed`, `providerOption`, `output`, `binary`, `b64`, `json`, `retries`, `timeout`, `session`. Preset `prompt` concatenates with runtime; `image` list-appends. New runtime negations: `--no-binary`, `--no-b64`, `--no-json`.

## Streaming, retry, timeout

- `--stream` (run only): tokens to stdout as they arrive. Mutually exclusive with `--json` and `--schema*`. Final newline appended if the stream didn't end with one.
- `--retries <n>`: attempts beyond the first on retryable provider errors (transport / 429 / 5xx). Exponential backoff. Streaming retries only fire if no chunks were emitted on the failed attempt.
- `--timeout <seconds>`: per-attempt hard timeout. Aborts via `AbortSignal`. Multiplied by retries for total wall time. Defaults: `run` / `image` / `speak` 300s, `transcribe` / `video` 600s.

All four verbs honor `--retries` and `--timeout`. Only `run` has `--stream`.

## Stdin / stdout discipline

- Results on stdout. Spinners, info, and warnings on stderr.
- For `run`: piped stdin concatenates into the prompt unless `--image -` or `--file -` claims the binary slot.
- Canonical pipelines:
  ```bash
  git diff | marmot --stream 'commit msg' | pbcopy
  marmot image 'cat' > cat.png
  marmot speak 'hello' | mpv -
  cat call.mp3 | marmot transcribe --format srt > call.srt
  marmot speak 'roundtrip' --play | marmot transcribe
  marmot image 'a marmot waving' | marmot video 'gentle waving, slight breeze'
  ```

## Pitfalls and quirks

- `--json` and `--stream` don't combine. `--stream` always wins and forces text.
- `--schema*` rejects `--stream` and `--text`. Object mode is always JSON.
- `--binary` on `image` requires `--n 1`. With multiple images you must write to files.
- AI verbs bypass marmot's response cache **by design** — sampling is non-deterministic and chat-mode sessions mutate history per call. Setting `providers.<slug>.cache.enabled true` for an AI-only provider is a no-op; `marmot config set` emits a stderr warning and `marmot doctor` surfaces the no-op as an informational check. The setting stays in the schema for forward-compat with hybrid providers.
- Cloudflare needs both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Missing either is a hard auth error.
- Ollama needs no key. Set `OLLAMA_HOST` if not at `http://localhost:11434`.
- Model id is validated against a 24h cache for `run`. If a freshly added model 404s, run `marmot ai cache refresh <provider>`. `image`, `speak`, and `transcribe` skip cache validation; the provider rejects unknown ids directly.
- Anthropic, Ollama don't support `image` / `speak` / `transcribe`. Provider check fails before the API call.
- `--speed` on `speak` is OpenAI-only. Other providers ignore it or error.
- `--instructions` only steers steerable voices like `gpt-4o-mini-tts`. Standard voices ignore it.
- `marmot speak --play` plus a pipe is the documented dual-output mode; both speakers and downstream get the bytes.
- For `transcribe`, `--json` is sugar for `--format json`. `--format` wins if both are passed.
