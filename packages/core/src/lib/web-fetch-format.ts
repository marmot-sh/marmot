// Shared HTML transformation for the `fetch` web verb. Provider adapters
// pull raw HTML from their upstream proxy and call `formatFetchResponse`
// to produce the final per-page output. Centralizing the conversion here
// keeps every fetch provider behavioural-equivalent — given the same raw
// HTML and the same requested format, they return the same page shape.

import TurndownService from 'turndown';

import type { WebFetchFormat } from '../types.js';

let cachedTurndown: TurndownService | null = null;

function getTurndown(): TurndownService {
  if (cachedTurndown) return cachedTurndown;
  cachedTurndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  return cachedTurndown;
}

const TITLE_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const NEXT_DATA_RE =
  /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i;
const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_RE = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const TAG_RE = /<[^>]+>/g;
const WS_RE = /\s+/g;
const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

function extractTitle(html: string): string | null {
  const m = TITLE_RE.exec(html);
  if (!m || !m[1]) return null;
  return decodeEntities(m[1].trim()) || null;
}

function decodeEntities(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e] ?? e);
}

function htmlToText(html: string): string {
  const stripped = html
    .replace(SCRIPT_RE, ' ')
    .replace(STYLE_RE, ' ')
    .replace(TAG_RE, ' ');
  return decodeEntities(stripped).replace(WS_RE, ' ').trim();
}

function extractNextData(html: string): unknown {
  const m = NEXT_DATA_RE.exec(html);
  if (!m || !m[1]) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

export type FormattedFetchPage = {
  content: string;
  title: string | null;
  nextData?: unknown;
};

/** Convert raw HTML into the shape requested by a `fetch` call.
 *  - 'html'     → return HTML verbatim.
 *  - 'markdown' → turndown conversion.
 *  - 'text'     → strip tags, drop script/style blocks, collapse whitespace.
 *  - 'next'     → parse `__NEXT_DATA__` JSON; content is empty. */
export function formatFetchResponse(
  html: string,
  format: WebFetchFormat,
): FormattedFetchPage {
  const title = extractTitle(html);
  if (format === 'html') {
    return { content: html, title };
  }
  if (format === 'markdown') {
    // Strip <script> and <style> first — turndown would otherwise emit the
    // raw CSS / JS as text content next to the actual page body.
    const cleaned = html.replace(SCRIPT_RE, '').replace(STYLE_RE, '');
    const md = getTurndown().turndown(cleaned);
    return { content: md, title };
  }
  if (format === 'text') {
    return { content: htmlToText(html), title };
  }
  // 'next'
  return { content: '', title, nextData: extractNextData(html) };
}
