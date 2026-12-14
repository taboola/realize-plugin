#!/usr/bin/env node
'use strict';

/**
 * Unit tests for the conversion-tracking guide reader.
 *
 * Run: node skills/web-fallback/scripts/test-tracking-docs.js
 *
 * No network: the download is exercised with a stub in place of fetch, and
 * the command line only with arguments it refuses before downloading. No dependencies, no
 * framework.
 */

const zlib = require('zlib');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);
const t = require('./tracking-docs.js');

let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) passed++;
  else failures.push(detail ? `${name}\n      ${detail}` : name);
}

function throwsWith(name, fn, type, pattern) {
  try {
    fn();
    failures.push(`${name}\n      did not throw`);
  } catch (e) {
    check(name, e instanceof type && pattern.test(e.message), `${e.constructor.name}: ${e.message}`);
  }
}

async function rejectsWith(name, promise, type, pattern) {
  try {
    await promise;
    failures.push(`${name}\n      did not reject`);
  } catch (e) {
    check(name, e instanceof type && pattern.test(e.message), `${e.constructor.name}: ${e.message}`);
  }
}

const SAMPLE = {
  siteTitle: 'Docs',
  sections: [
    {
      name: 'Conversion Tracking',
      pages: [
        { title: 'Add event pixels manually', path: 'pixel/docs/add-event-pixels-manually', html: '<h1>Overview</h1><p>Copy the event code.</p>' },
        { title: 'The S2S postback URL', path: 'pixel/docs/the-postback-url', html: '<p>Send the click id back. S2S, S2S, S2S. See <a href="/pixel/docs/add-event-pixels-manually">events</a> and <a href="/pixel/docs/gone-guide">gone</a> and <a href="/pixel/docs/empty-stub">stub</a>.</p>' },
        { title: 'Empty stub', path: 'pixel/docs/empty-stub', html: '' },
        { title: 'Bad slug', path: 'pixel/docs/../other/x', html: '<p>hidden</p>' },
        { title: 'Huge', path: 'pixel/docs/huge', html: `<p>${'hidden '.repeat(200000)}</p>` },
        { title: 'Nested', path: 'pixel/docs/a/b', html: '<p>hidden</p>' },
      ],
    },
    {
      name: 'API reference',
      pages: [
        { title: 'Campaigns', path: 'other-section/reference/campaigns', html: '<p>postback campaigns endpoint</p>' },
        { title: 'Lookalike', path: 'other-section/docs/pixel/docs/x', html: '<p>postback</p>' },
      ],
    },
    // A tracking page filed under another section still qualifies by its path;
    // a duplicate slug does not appear twice.
    { name: 'Renamed', pages: [
      { title: 'Shopify', path: 'pixel/docs/conversion-tracking-for-shopify', html: '<p>Install the app.</p>' },
      { title: 'Dup', path: 'pixel/docs/the-postback-url', html: '<p>second copy</p>' },
    ] },
    { name: 'Broken', pages: 'not a list' },
    null,
  ],
};

function response(status, buffer) {
  return {
    status,
    body: (async function* () {
      for (let i = 0; i < buffer.length; i += 7) yield buffer.subarray(i, i + 7);
    })(),
  };
}

(async () => {
  // --- the section filter ---------------------------------------------------
  const pages = t.trackingPages(SAMPLE);
  const slugs = pages.map((p) => p.slug).sort();
  check(
    'only conversion-tracking guides are exposed',
    JSON.stringify(slugs) === JSON.stringify(['add-event-pixels-manually', 'conversion-tracking-for-shopify', 'the-postback-url']),
    JSON.stringify(slugs)
  );
  check('no page text from another section leaks in', !pages.some((p) => /campaigns endpoint|hidden|second copy/.test(p.text)));
  check('find never returns an API page', t.find(pages, 'campaigns endpoint').length === 0);
  const postback = pages.find((p) => p.slug === 'the-postback-url').text;
  check('a link keeps its slug only for a guide that can be printed', /events \(add-event-pixels-manually\) and gone and stub\./.test(postback), postback);

  // --- search -----------------------------------------------------------------
  const hits = t.find(pages, 'S2S postback');
  check('find ranks the best match first', hits[0] && hits[0].slug === 'the-postback-url', JSON.stringify(hits.map((p) => p.slug)));
  check('find matches on the slug', t.find(pages, 'shopify')[0].slug === 'conversion-tracking-for-shopify');
  check('find returns nothing for no match', t.find(pages, 'zzqq').length === 0);
  check('find honours its limit', t.find(pages, 'the event install', 1).length === 1);
  throwsWith('find refuses an empty query', () => t.find(pages, ' ! '), t.InputError, /search word/);
  throwsWith('find refuses a query of filler words', () => t.find(pages, 'how do the'), t.InputError, /search word/);

  // Ranking: a rare word beats words most guides contain, short words match
  // whole, long words match on a shared beginning.
  const many = [];
  for (let i = 0; i < 12; i++) many.push({ slug: `install-guide-${i}`, title: `Install the pixel ${i}`, text: 'Install the pixel on this page. This id is valid.' });
  many.push({ slug: 'spa-guide', title: 'Single-page apps', text: 'For an SPA, fire the pixel on route change.' });
  many.push({ slug: 'verification-tool', title: 'Verification', text: 'Check that events arrive.' });
  many.push({ slug: 'account-id', title: 'Your account ID', text: 'Find the id in the menu.' });
  check('a rare word outranks common ones', t.find(many, 'install pixel page spa')[0].slug === 'spa-guide', JSON.stringify(t.find(many, 'install pixel page spa').map((p) => p.slug)));
  check('a long word matches on its beginning', t.find(many, 'verify')[0].slug === 'verification-tool');
  many.push({ slug: 'post-purchase', title: 'Post purchase page', text: 'After the post purchase step.' });
  many.push({ slug: 'postback-url', title: 'The postback URL', text: 'Send it back.' });
  check('a shorter page word does not match a longer search word', t.find(many, 'postback').length === 1 && t.find(many, 'postback')[0].slug === 'postback-url', JSON.stringify(t.find(many, 'postback').map((p) => p.slug)));
  check('a short word matches whole words only', t.find(many, 'id')[0].slug === 'account-id', JSON.stringify(t.find(many, 'id').map((p) => p.slug)));

  // --- page lookup ----------------------------------------------------------------
  const page = t.getPage(pages, 'add-event-pixels-manually');
  const out = t.renderPage(page);
  check('page prints title, url and text', /^title: Add event pixels manually\nurl: https:\/\/developers\.taboola\.com\/pixel\/docs\/add-event-pixels-manually\n\n# Overview\n\nCopy the event code\.\n$/.test(out), JSON.stringify(out));
  check('a long page is cut with a note', /\[guide cut here/.test(t.renderPage({ slug: 'x', title: 'x', text: 'a'.repeat(50) }, 10)));
  throwsWith('page refuses a path-shaped slug', () => t.getPage(pages, '../other/x'), t.InputError, /slug is/);
  throwsWith('page refuses an unknown slug', () => t.getPage(pages, 'campaigns'), t.InputError, /no conversion-tracking guide/);

  // --- html to text -------------------------------------------------------------------
  const text = t.htmlToText(
    '<style>.a{color:red}</style><h2>Steps</h2><ol><li><p>Open &amp; copy</p></li><li>Paste</li></ol>'
      + '<img src="x.png"><table><tr><th>Name</th><th>Type</th></tr><tr><td>id</td><td>Long</td></tr></table>'
      + '<pre><code>&lt;script&gt;\n  go();\n&lt;/script&gt;</code></pre><p>Done&nbsp;now &#39;ok&#39; &#x1F44D;</p>'
  );
  check('headings, lists, tables and code keep their shape',
    text === "## Steps\n\n- Open & copy\n\n- Paste\n\nName | Type\n\nid | Long\n\n```\n<script>\n  go();\n</script>\n```\n\nDone now 'ok' \u{1F44D}",
    JSON.stringify(text));
  check('styling and images are dropped', !/color|png/.test(text));
  check('a link to another tracking guide keeps its slug',
    t.htmlToText('<p>See <a href="/pixel/docs/the-postback-url#params">the postback</a>.</p>') === 'See the postback (the-postback-url).');
  check('any other link keeps only its text',
    t.htmlToText('<p><a href="https://example.com/x">out</a> <a href="/other-section/reference/y">api</a> <a href="/pixel/docs/../z">up</a></p>') === 'out api up');
  check('a table cell with blocks stays one cell',
    t.htmlToText('<table><tr><td><p>click-id</p></td><td><p>String</p><p>Required</p></td></tr></table>') === 'click-id | String Required');
  check('a stray placeholder character does no harm', t.htmlToText('<p>a\u00000\u0000b</p><pre>x</pre>') === 'a0b\n\n```\nx\n```');
  check('an unknown entity that names an object property stays as written', t.htmlToText('<p>&constructor; &amp;lt;</p>') === '&constructor; &lt;');
  const started = Date.now();
  for (const piece of ['<a href="/pixel/docs/x"', '<a ', '<a>', '<', '<td ', '<td>', '<pre>', '<script>', '<!--', '<h1 ', ' |']) {
    t.htmlToText(piece.repeat(Math.floor((64 * 1024) / piece.length)) + 'x');
  }
  check('tags that never close do not stall the conversion', Date.now() - started < 3000, `${Date.now() - started} ms`);
  {
    const data = { sections: [{ pages: [
      { title: 'Empty', path: 'pixel/docs/only-an-image', html: '<p><img src="x"></p>' },
      { title: 'Linker', path: 'pixel/docs/linker', html: '<p>see <a href="/pixel/docs/only-an-image">A</a> and <a href="/pixel/docs/linker">me</a></p>' },
    ] }] };
    const out = t.trackingPages(data);
    check('a guide with no text is dropped', out.length === 1 && out[0].slug === 'linker', JSON.stringify(out));
    check('a link to a dropped guide loses its slug', out[0].text === 'see A and me (linker)', out[0].text);
  }
  check('collapsible blocks keep their text', t.htmlToText('<details><summary>More</summary><p>Inside</p></details>') === 'More\n\nInside');

  // --- the content file -----------------------------------------------------------------
  const json = Buffer.from(JSON.stringify(SAMPLE));
  check('a gzipped file is unpacked', t.parseContent(zlib.gzipSync(json)).sections.length === SAMPLE.sections.length);
  check('a plain file is accepted', t.parseContent(json).sections.length === SAMPLE.sections.length);
  throwsWith('a non-JSON file is refused', () => t.parseContent(Buffer.from('<html>welcome</html>')), t.SourceError, /expected format/);
  throwsWith('a file without sections is refused', () => t.parseContent(Buffer.from('{"pages":[]}')), t.SourceError, /expected format/);
  throwsWith('a broken archive is refused', () => t.parseContent(Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.from('junk')])), t.SourceError, /unpacked/);
  throwsWith('an oversized archive is refused', () => t.parseContent(zlib.gzipSync(Buffer.alloc(4096, 0x20)), { maxUnpackedBytes: 1024 }), t.SourceError, /unpacked/);

  // --- the download ------------------------------------------------------------------------
  const calls = [];
  const ok = await t.download(async (url, init) => {
    calls.push({ url, init });
    return response(200, zlib.gzipSync(json));
  });
  check('download returns the body', t.parseContent(ok).sections.length === SAMPLE.sections.length);
  check('download asks for the one fixed address', calls.length === 1 && calls[0].url === t.SOURCE_URL && /^https:\/\/developers\.taboola\.com\//.test(t.SOURCE_URL));
  check('download does not follow redirects', calls[0].init.redirect === 'manual');
  check('download sends no body', calls[0].init.body === undefined && (calls[0].init.method || 'GET') === 'GET');
  let redirectCalls = 0;
  await rejectsWith('a redirect is a failure', t.download(async () => { redirectCalls++; return response(302, Buffer.alloc(0)); }), t.SourceError, /status 302/);
  check('a redirect is not followed', redirectCalls === 1);
  const broken = (err) => ({ status: 200, body: (async function* () { yield Buffer.from('ab'); throw err; })() });
  await rejectsWith('a drop during the download is named', t.download(async () => broken(new Error('terminated'))), t.SourceError, /cut off: terminated/);
  await rejectsWith('a timeout during the download is named', t.download(async () => broken(Object.assign(new Error('x'), { name: 'TimeoutError' }))), t.SourceError, /timed out/);
  await rejectsWith('an error status is a failure', t.download(async () => response(404, Buffer.from('no'))), t.SourceError, /status 404/);
  await rejectsWith('an oversized download is stopped', t.download(async () => response(200, Buffer.alloc(100)), { maxBytes: 50 }), t.SourceError, /larger than expected/);
  await rejectsWith('a network failure is named', t.download(async () => { throw Object.assign(new Error('fetch failed'), { cause: new Error('ENOTFOUND') }); }), t.SourceError, /could not reach.*ENOTFOUND/);
  await rejectsWith('a timeout is named', t.download(async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }), t.SourceError, /timed out/);

  // --- arguments -------------------------------------------------------------------------------
  check('find joins its words', t.parseArgs(['find', 'pixel', 'shopify']).value === 'pixel shopify');
  check('page takes one slug', t.parseArgs(['page', 'the-postback-url']).value === 'the-postback-url');
  throwsWith('an unknown command is refused', () => t.parseArgs(['fetch', 'x']), t.InputError, /usage/);
  throwsWith('no arguments is refused', () => t.parseArgs([]), t.InputError, /usage/);
  throwsWith('options are refused', () => t.parseArgs(['find', '--url', 'x']), t.InputError, /unknown option/);
  throwsWith('page refuses two slugs', () => t.parseArgs(['page', 'a', 'b']), t.InputError, /exactly one/);
  throwsWith('find refuses no words', () => t.parseArgs(['find']), t.InputError, /needs search words/);
  throwsWith('find refuses filler words before downloading', () => t.parseArgs(['find', '!!']), t.InputError, /search word/);
  throwsWith('page refuses a bad slug before downloading', () => t.parseArgs(['page', '../x']), t.InputError, /slug is/);

  // Usage errors exit 2 before any download is attempted.
  const script = path.join(__dirname, 'tracking-docs.js');
  const exitOf = async (args) => {
    try {
      await run(process.execPath, [script, ...args], { timeout: 15_000 });
      return { code: 0 };
    } catch (e) {
      return { code: e.code, stderr: e.stderr };
    }
  };
  const usage = await exitOf(['download', 'https://example.com/']);
  check('cli exits 2 on a usage error', usage.code === 2 && /usage/.test(usage.stderr), JSON.stringify(usage));
  const badSlug = await exitOf(['page', '../x']);
  check('cli exits 2 on a bad slug', badSlug.code === 2 && /slug is/.test(badSlug.stderr), JSON.stringify(badSlug));

  console.log(`${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const x of failures) console.log(`  FAIL ${x}`);
    process.exit(1);
  }
})().catch((e) => {
  console.log(`test harness crashed: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
