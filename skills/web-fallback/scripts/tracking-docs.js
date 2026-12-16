#!/usr/bin/env node
'use strict';

/**
 * Realize Plugin — conversion-tracking developer guides, read as text.
 *
 * Taboola's developer documentation site builds its pages in the browser, so
 * a page fetch returns an empty shell with no article text. The site also
 * publishes one compressed file holding the content of every page. This
 * script downloads that one file and exposes ONLY the conversion-tracking
 * guides in it (pages under `pixel/docs/`): finding a guide by keyword, and
 * printing one guide as plain text.
 *
 * Usage:
 *   node tracking-docs.js find '<words>'
 *   node tracking-docs.js page <slug>
 *
 * `find` prints up to MAX_RESULTS lines of `<slug><TAB><title>`, best match
 * first. `page` prints `title:` and `url:` lines, a blank line, then the
 * guide as text. A link to another conversion-tracking guide is printed as
 * `link text (slug)`, so the next guide can be opened with `page`.
 *
 * Exit 0 on success (including "no matching guide"), 1 when the file could
 * not be downloaded or read, 2 on a usage error or an unknown slug.
 *
 * What the script will not do, by construction:
 * - It fetches one fixed https URL. The address is a constant, not an
 *   argument, and a redirect is treated as a failure, not followed.
 * - It sends nothing: a plain GET with no query string, body, or cookies.
 *   The words given to `find` are matched locally and never leave the machine.
 * - It reads and writes no local files.
 * - It never returns the API reference, the publisher guides, or any other
 *   section of the file. The filter is on the page path, not on a section
 *   name, so a renamed section cannot widen it.
 *
 * Requires Node 18+ on PATH. Claude Code's native and desktop installs do not
 * provide one; when `node` is missing the skill goes on without this source.
 * No dependencies.
 */

const zlib = require('zlib');

const SOURCE_URL = 'https://developers.taboola.com/content.json.gz';
const PAGE_URL_BASE = 'https://developers.taboola.com/';
const ALLOWED_PATH_PREFIX = 'pixel/docs/';
const TIMEOUT_MS = 20_000;
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;
const MAX_RESULTS = 8;
const MAX_PAGE_CHARS = 40_000;
// A guide's source HTML is at most a few tens of KB. Anything far beyond that
// is not a guide, and converting it would be slow, so it is skipped.
const MAX_PAGE_HTML_CHARS = 64 * 1024;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;
// Words too common to tell one guide from another.
const STOPWORDS = new Set([
  'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for', 'from', 'how', 'in', 'is', 'it', 'my',
  'of', 'on', 'or', 'the', 'to', 'up', 'use', 'using', 'what', 'when', 'where', 'which', 'with', 'working',
]);
const USER_AGENT = 'Mozilla/5.0 (compatible; RealizePluginDocs/1.0)';

class InputError extends Error {}
class SourceError extends Error {}

/** Download the content file. `fetchImpl` is injectable for tests. */
async function download(fetchImpl = fetch, opts = {}) {
  const maxBytes = opts.maxBytes ?? MAX_DOWNLOAD_BYTES;
  let res;
  try {
    res = await fetchImpl(SOURCE_URL, {
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
      headers: { 'user-agent': USER_AGENT, accept: '*/*' },
    });
  } catch (e) {
    if (e && e.name === 'TimeoutError') throw new SourceError('timed out');
    const reason = e && e.cause && e.cause.message ? ` (${e.cause.message})` : '';
    throw new SourceError(`could not reach the documentation site: ${e && e.message ? e.message : e}${reason}`);
  }
  if (res.status !== 200) {
    throw new SourceError(`the documentation site answered with status ${res.status}`);
  }
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > maxBytes) throw new SourceError('the documentation file is larger than expected');
      chunks.push(Buffer.from(chunk));
    }
  } catch (e) {
    if (e instanceof SourceError) throw e;
    if (e && e.name === 'TimeoutError') throw new SourceError('timed out');
    throw new SourceError(`the download was cut off: ${e && e.message ? e.message : e}`);
  }
  return Buffer.concat(chunks, total);
}

/** Unpack (when gzipped) and parse the content file. */
function parseContent(buffer, opts = {}) {
  let raw = buffer;
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    try {
      raw = zlib.gunzipSync(buffer, { maxOutputLength: opts.maxUnpackedBytes ?? MAX_UNPACKED_BYTES });
    } catch (e) {
      throw new SourceError(`the documentation file could not be unpacked: ${e.message}`);
    }
  }
  let data;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new SourceError('the documentation file is not in the expected format');
  }
  if (!data || !Array.isArray(data.sections)) {
    throw new SourceError('the documentation file is not in the expected format');
  }
  return data;
}

/**
 * The conversion-tracking guides, and nothing else. A page qualifies only by
 * its own path, whichever section it sits in. Pages with no text are dropped.
 */
function trackingPages(data) {
  const found = [];
  const taken = new Set();
  for (const section of data.sections) {
    if (!section || !Array.isArray(section.pages)) continue;
    for (const p of section.pages) {
      if (!p || typeof p.path !== 'string' || typeof p.html !== 'string') continue;
      if (!p.path.startsWith(ALLOWED_PATH_PREFIX)) continue;
      if (p.html.length > MAX_PAGE_HTML_CHARS || p.html.trim() === '') continue;
      const slug = p.path.slice(ALLOWED_PATH_PREFIX.length);
      if (!SLUG_PATTERN.test(slug) || taken.has(slug)) continue;
      taken.add(slug);
      const text = htmlToText(p.html, () => false);
      if (text) found.push({ slug, title: String(p.title || slug).replace(/\s+/g, ' ').trim(), html: p.html, text });
    }
  }
  // A link keeps its slug only when it leads to a guide `page` can print, so
  // guides that link to another guide are converted again now that the set of
  // printable guides is known.
  const printable = new Set(found.map((p) => p.slug));
  return found.map((p) => ({
    slug: p.slug,
    title: p.title,
    text: p.html.includes('/pixel/docs/') ? htmlToText(p.html, (slug) => printable.has(slug)) : p.text,
  }));
}

const GUIDE_LINK = /\bhref="\/pixel\/docs\/([a-z0-9][a-z0-9-]{0,99})(?:#[^"]*)?"/i;
const ENTITIES = Object.assign(Object.create(null), { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' });

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    const hit = ENTITIES[name.toLowerCase()];
    return hit === undefined ? whole : hit;
  });
}

/**
 * Replace every `<name ...>...</name>` element (names is a regex alternation)
 * with `fn(inner, name, openTag)`. One pass over the text, so a page full of
 * tags that never close costs no more than any other page; an element that
 * never closes is left as it is.
 */
function replaceElements(s, names, fn) {
  const tag = new RegExp(`<(/?)(${names})\\b[^<>]*>`, 'gi');
  let out = '';
  let last = 0;
  let open = null;
  let m;
  while ((m = tag.exec(s))) {
    const name = m[2].toLowerCase();
    if (!open) {
      if (!m[1]) open = { name, start: m.index, bodyStart: tag.lastIndex, tag: m[0] };
    } else if (m[1] && name === open.name) {
      out += s.slice(last, open.start) + fn(s.slice(open.bodyStart, m.index), name, open.tag);
      last = tag.lastIndex;
      open = null;
    }
  }
  return out + s.slice(last);
}

function dropComments(s) {
  let out = '';
  let last = 0;
  for (;;) {
    const start = s.indexOf('<!--', last);
    const end = start < 0 ? -1 : s.indexOf('-->', start + 4);
    if (end < 0) break;
    out += s.slice(last, start);
    last = end + 3;
  }
  return out + s.slice(last);
}

/** A line without the empty table cells at its end. */
function tidyLine(line) {
  const t = line.replace(/[ \t]+/g, ' ').trim();
  let end = t.length;
  while (end > 0 && t[end - 1] === '|' && (end === 1 || t[end - 2] === ' ')) end -= end === 1 ? 1 : 2;
  return t.slice(0, end).trim();
}

/**
 * Turn a guide's HTML into readable text: headings, list items, table rows
 * and code blocks keep their shape; styling and images go. A link keeps its
 * text; a link to another conversion-tracking guide also keeps that guide's
 * slug, and every other link target is dropped. `isGuide` says whether a slug
 * names a guide this script can print.
 */
function htmlToText(html, isGuide = () => true) {
  // The placeholder character used for code blocks below must not arrive in
  // the source.
  let s = String(html).replace(/\u0000/g, '');
  s = replaceElements(s, 'style|script', () => '');
  s = dropComments(s);
  // Code blocks keep their line breaks; everything else is re-flowed.
  const blocks = [];
  s = replaceElements(s, 'pre', (body) => {
    blocks.push(decodeEntities(body.replace(/<[^<>]+>/g, '')).replace(/^\n+|\s+$/g, ''));
    return `<p>\u0000${blocks.length - 1}\u0000</p>`;
  });
  s = s.replace(/\s+/g, ' ');
  s = replaceElements(s, 'a', (body, _name, openTag) => {
    const m = GUIDE_LINK.exec(openTag);
    return m && isGuide(m[1]) ? `${body} (${m[1]})` : body;
  });
  // A table cell is one cell of one row, whatever blocks it holds.
  s = replaceElements(s, 't[dh]', (body, name) =>
    `<${name}>${body.replace(/<\/?(p|div|br|ul|ol|li|blockquote)\b[^<>]*>/gi, ' ')}</${name}>`);
  s = s.replace(/<h([1-6])\b[^<>]*>/gi, (_, n) => `\n\n${'#'.repeat(Number(n))} `);
  s = s.replace(/<li\b[^<>]*>(\s*<p\b[^<>]*>)?/gi, '\n- ');
  s = s.replace(/<\/t[dh]\s*>/gi, ' | ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|h[1-6]|ul|ol|table|tr|blockquote|details|summary)\s*>/gi, '\n\n');
  s = s.replace(/<(p|div|ul|ol|table|tr|blockquote|details|summary|hr)\b[^<>]*>/gi, '\n');
  s = s.replace(/<[^<>]+>/g, '');
  s = decodeEntities(s);
  s = s.split('\n').map(tidyLine).join('\n');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `\`\`\`\n${blocks[Number(i)]}\n\`\`\``);
  return s;
}

function words(text) {
  return String(text).toLowerCase().match(/[a-z0-9]+/g) || [];
}

/** The distinct search words of a query, without the too-common ones. */
function queryTerms(query) {
  const terms = [...new Set(words(query))].filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  if (terms.length === 0) throw new InputError('give at least one distinctive search word of two or more letters or digits');
  return terms;
}

/**
 * Does a page word match a search word? Short words must match whole, so
 * `id` does not hit "valid". Longer ones match on a shared beginning, so
 * `verify` finds "verification" and `conversion` finds "conversions".
 */
function wordMatches(word, term) {
  if (term.length <= 3) return word === term;
  const stem = term.slice(0, Math.max(4, term.length - 2));
  return word.startsWith(stem);
}

function countMatches(wordList, term) {
  let n = 0;
  for (const w of wordList) if (wordMatches(w, term)) n++;
  return n;
}

/**
 * Rank guides for a query. A word found in few guides counts for more than
 * one found in most of them, and a title hit outweighs a slug hit outweighs
 * body hits.
 */
function find(pages, query, limit = MAX_RESULTS) {
  const terms = queryTerms(query);
  const indexed = pages.map((p) => ({
    page: p,
    title: words(p.title),
    slug: words(p.slug),
    body: words(p.text),
  }));
  const scores = new Map();
  for (const t of terms) {
    const hits = [];
    for (const x of indexed) {
      const s = (countMatches(x.title, t) ? 10 : 0) + (countMatches(x.slug, t) ? 5 : 0) + Math.min(countMatches(x.body, t), 5);
      if (s > 0) hits.push([x.page, s]);
    }
    if (hits.length === 0) continue;
    const rarity = Math.log(1 + pages.length / hits.length);
    for (const [page, s] of hits) scores.set(page, (scores.get(page) || 0) + s * rarity);
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].slug.localeCompare(b[0].slug))
    .slice(0, limit)
    .map(([page]) => page);
}

function getPage(pages, slug) {
  if (!SLUG_PATTERN.test(String(slug))) {
    throw new InputError('a slug is lowercase letters, digits and hyphens, as printed by `find`');
  }
  const page = pages.find((p) => p.slug === slug);
  if (!page) throw new InputError(`no conversion-tracking guide named ${slug}; run \`find\` to list matches`);
  return page;
}

function renderPage(page, maxChars = MAX_PAGE_CHARS) {
  const cut = page.text.length > maxChars;
  const text = cut ? `${page.text.slice(0, maxChars)}\n\n[guide cut here: longer than this tool prints]` : page.text;
  return `title: ${page.title}\nurl: ${PAGE_URL_BASE}${ALLOWED_PATH_PREFIX}${page.slug}\n\n${text}\n`;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== 'find' && command !== 'page') {
    throw new InputError("usage: node tracking-docs.js find '<words>'  |  node tracking-docs.js page <slug>");
  }
  if (rest.some((a) => a.startsWith('--'))) throw new InputError(`unknown option ${rest.find((a) => a.startsWith('--'))}`);
  if (command === 'page') {
    if (rest.length !== 1) throw new InputError('`page` takes exactly one slug');
    if (!SLUG_PATTERN.test(rest[0])) {
      throw new InputError('a slug is lowercase letters, digits and hyphens, as printed by `find`');
    }
    return { command, value: rest[0] };
  }
  if (rest.length === 0) throw new InputError('`find` needs search words');
  queryTerms(rest.join(' '));
  return { command, value: rest.join(' ') };
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
  let pages;
  try {
    pages = trackingPages(parseContent(await download()));
    if (pages.length === 0) throw new SourceError('the documentation file holds no conversion-tracking guides');
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
  try {
    if (args.command === 'find') {
      const hits = find(pages, args.value);
      if (hits.length === 0) console.log('no matching guide');
      for (const p of hits) console.log(`${p.slug}\t${p.title}`);
    } else {
      process.stdout.write(renderPage(getPage(pages, args.value)));
    }
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
}

module.exports = {
  download,
  parseContent,
  trackingPages,
  htmlToText,
  find,
  getPage,
  renderPage,
  parseArgs,
  InputError,
  SourceError,
  SOURCE_URL,
  ALLOWED_PATH_PREFIX,
  MAX_RESULTS,
};

if (require.main === module) {
  main().catch((e) => {
    console.error(`error: ${e && e.message ? e.message : e}`);
    process.exit(1);
  });
}
