import { describe, expect, it } from 'vitest';

import { formatFetchResponse } from '../src/lib/web-fetch-format.js';

const SAMPLE = `<!doctype html>
<html>
  <head>
    <title>Hello &amp; goodbye</title>
    <style>.x { color: red; }</style>
    <script>window.evil = true;</script>
  </head>
  <body>
    <h1>Hi</h1>
    <p>This is <a href="https://example.com">a link</a>.</p>
  </body>
</html>`;

describe('formatFetchResponse', () => {
  it('html → returns input verbatim and extracts title', () => {
    const r = formatFetchResponse(SAMPLE, 'html');
    expect(r.content).toBe(SAMPLE);
    expect(r.title).toBe('Hello & goodbye');
    expect(r.nextData).toBeUndefined();
  });

  it('markdown → converts headings, paragraphs, and links via turndown', () => {
    const r = formatFetchResponse(SAMPLE, 'markdown');
    expect(r.content).toContain('# Hi');
    expect(r.content).toContain('[a link](https://example.com)');
    expect(r.title).toBe('Hello & goodbye');
  });

  it('text → strips tags, drops script/style content, collapses whitespace', () => {
    const r = formatFetchResponse(SAMPLE, 'text');
    expect(r.content).toContain('Hi');
    expect(r.content).toContain('This is a link .');
    expect(r.content).not.toContain('window.evil');
    expect(r.content).not.toContain('color: red');
    expect(r.content).not.toContain('<');
    expect(r.title).toBe('Hello & goodbye');
  });

  it('next → extracts __NEXT_DATA__ JSON and leaves content empty', () => {
    const html = `<html><head><title>NX</title></head><body>
      <script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"foo":42}}}</script>
    </body></html>`;
    const r = formatFetchResponse(html, 'next');
    expect(r.content).toBe('');
    expect(r.title).toBe('NX');
    expect(r.nextData).toEqual({ props: { pageProps: { foo: 42 } } });
  });

  it('next → returns nextData null when __NEXT_DATA__ is missing', () => {
    const r = formatFetchResponse('<html><body><p>plain</p></body></html>', 'next');
    expect(r.content).toBe('');
    expect(r.nextData).toBeNull();
  });

  it('next → returns nextData null when payload is not valid JSON', () => {
    const html = `<script id="__NEXT_DATA__">not json {{{</script>`;
    const r = formatFetchResponse(html, 'next');
    expect(r.nextData).toBeNull();
  });

  it('title → returns null when <title> is missing', () => {
    const r = formatFetchResponse('<p>no head</p>', 'html');
    expect(r.title).toBeNull();
  });
});
