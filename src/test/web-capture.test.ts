// @vitest-environment node
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request, type RequestOptions } from 'node:https';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureWebPage, htmlToMarkdown, replaceImagesWithDescriptions, validateCaptureUrl } from '../../electron/vault/web-capture';
import { sanitizeHtmlFragment } from '../../electron/vault/html-sanitize';

const { lookup } = vi.hoisted(() => ({
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}));
vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('node:https', () => ({ request: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

async function beginCapture(captureOptions?: { downloadImages?: boolean }) {
  const outgoing = Object.assign(new EventEmitter(), {
    end: vi.fn(),
    destroy: vi.fn((error: Error) => {
      outgoing.emit('error', error);
      outgoing.emit('close');
      return outgoing;
    }),
  });
  vi.mocked(request).mockReturnValue(outgoing as unknown as ClientRequest);
  const result = captureWebPage('https://example.org/article', 'Web Assets/image-a1b2c3d4-', captureOptions);
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  const [options, callback] = vi.mocked(request).mock.calls[0] as unknown as [
    RequestOptions,
    (response: IncomingMessage) => void,
  ];
  const response = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headers: { 'content-type': 'text/html' },
  });
  callback(response as unknown as IncomingMessage);
  return { result, options, response, outgoing };
}

describe('web capture conversion and URL validation', () => {
  it('preserves headings, emphasis, safe links and downloaded local images', () => {
    const html =
      '<h1>Research</h1><p>A <strong>bold</strong> &amp; useful page &amp;lt;safe&amp;gt;.</p><a href="/source">Read source</a><script>steal()</script><img src="/photo.png" alt="Photo"><img src="https://remote.example/image.png">';
    const output = htmlToMarkdown(
      html,
      'https://example.org/page',
      new Map([['https://example.org/photo.png', 'Web Assets/image-a1b2c3d4-1.png']]),
    );
    expect(output).toContain('# Research');
    expect(output).toContain('**bold** & useful page &lt;safe&gt;.');
    expect(output).toContain('&lt;safe&gt;');
    expect(output).toContain('[Read source](https://example.org/source)');
    expect(output).toContain('![Photo](Web Assets/image-a1b2c3d4-1.png)');
    expect(output).not.toContain('steal');
    expect(output).not.toContain('remote.example');
    expect(
      htmlToMarkdown(
        '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>',
        'https://example.org',
      ),
    ).toContain('| A | B |');
    expect(htmlToMarkdown('<table><tr><td>a\\b|c</td></tr></table>', 'https://example.org')).toContain(
      '| a\\\\b\\|c |',
    );
  });

  it('sanitizes capture HTML and keeps a partial-image notice in the saved representation', async () => {
    const { result, response, outgoing } = await beginCapture();
    response.emit(
      'data',
      Buffer.from(
        '<title>Research</title><h1>Research</h1><script>steal()</script><form><input></form><a href="../source">Read</a><img src="https://example.org/missing.png">',
      ),
    );
    response.emit('end');
    outgoing.emit('close');
    await expect(result).resolves.toMatchObject({
      sourceUrl: 'https://example.org/article',
      omittedImages: 1,
      html: expect.stringContaining('Capture notice'),
      markdown: expect.stringContaining('Capture notice'),
    });
    const capture = await result;
    expect(capture.html).toContain('<h1>Research</h1>');
    expect(capture.html).toContain('https://example.org/source');
    expect(capture.html).not.toContain('<script');
    expect(capture.html).not.toContain('<form');
    expect(capture.html).not.toContain('steal()');
  });

  it('keeps the article when a page script writes a script tag', async () => {
    // Regression: capturing a page like the XDA article used to produce
    // an HTML Note with no article text at all. A script body containing
    // a `<script>` string with a backslash-escaped close (`<\/script>`)
    // corrupted the sanitizer's blocked-element stack, so everything
    // after it — the whole article — was swallowed.
    const { result, response, outgoing } = await beginCapture();
    response.emit(
      'data',
      Buffer.from(
        '<html><head><title>Everyday tasks</title>' +
          `<script>document.write('<script src="a.js"><\\/script>');</script>` +
          '</head><body><h1>Everyday tasks</h1><article><p>Do the thing in a browser.</p></article></body></html>',
      ),
    );
    response.emit('end');
    outgoing.emit('close');
    const capture = await result;
    expect(capture.html).toContain('<h1>Everyday tasks</h1>');
    expect(capture.html).toContain('Do the thing in a browser.');
    expect(capture.html).not.toContain('<script');
    expect(capture.html).not.toContain('document.write');
    expect(capture.markdown).toContain('Do the thing in a browser.');
  });

  it('retains accessible headings, table structure, safe links, and localized raster references', () => {
    const safe = sanitizeHtmlFragment(
      '<h2>Section</h2><table><tr><th scope="col">A</th><td>B</td></tr></table><a href="../link">Link</a><img src="/image.png" alt="Chart">',
      {
        allowVaultImages: true,
        baseUrl: 'https://example.org/page/',
        imageReferences: new Map([['https://example.org/image.png', 'Attachments/Capture/image.png']]),
      },
    );
    expect(safe).toContain('<h2>Section</h2>');
    expect(safe).toContain('<table>');
    expect(safe).toContain('href="https://example.org/link"');
    expect(safe).toContain('src="Attachments/Capture/image.png" alt="Chart"');
  });

  describe('bounded HTTPS downloads', () => {
    it('pins the validated address family and downloads an HTML page', async () => {
      const { result, options, response, outgoing } = await beginCapture();
      expect(options.family).toBe(4);
      const callback = vi.fn();
      options.lookup!('example.org', {}, callback);
      expect(callback).toHaveBeenCalledWith(null, '93.184.216.34', 4);
      response.emit('data', Buffer.from('<title>Research</title><h1>Research</h1>'));
      response.emit('end');
      outgoing.emit('close');
      await expect(result).resolves.toMatchObject({
        title: 'Research',
        markdown: expect.stringContaining('# Research'),
      });
    });

    it.each(['error', 'aborted'])('rejects an interrupted response (%s)', async (event) => {
      const { result, response, outgoing } = await beginCapture();
      const rejected = expect(result).rejects.toThrow(/interrupted/);
      response.emit(event, new Error('Download interrupted'));
      outgoing.emit('close');
      await rejected;
    });

    it('enforces a deadline even when a server keeps sending data', async () => {
      vi.useFakeTimers();
      try {
        const { result, response } = await beginCapture();
        const rejected = expect(result).rejects.toThrow(/timed out/);
        await vi.advanceTimersByTimeAsync(6_000);
        response.emit('data', Buffer.from('partial'));
        await vi.advanceTimersByTimeAsync(6_000);
        await rejected;
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('accepts only public HTTPS URLs without credentials or nonstandard ports', () => {
    expect(validateCaptureUrl('https://example.org/article')).toBe('https://example.org/article');
    for (const url of [
      'http://example.org/',
      'https://localhost/',
      'https://127.0.0.1/',
      '******example.org/',
      'https://example.org:8443/',
    ]) {
      expect(() => validateCaptureUrl(url)).toThrow();
    }
  });

  it.each([
    '192.0.0.8',
    '192.0.2.1',
    '198.51.100.1',
    '203.0.113.1',
    '192.88.99.1',
    '198.18.0.1',
    '100.64.0.1',
    '240.0.0.1',
    '[2001:db8::1]',
    '[2001:2::1]',
    '[2002:7f00:1::]',
    '[4000::1]',
    '[64:ff9b::a00:1]',
    '[::ffff:192.0.2.1]',
    '[::ffff:c000:201]',
  ])('rejects special-purpose literal addresses (%s)', (address) => {
    expect(() => validateCaptureUrl(`https://${address}/`)).toThrow(/public/);
  });

  it.each(['192.0.2.1', '198.51.100.1', '203.0.113.1', '2001:db8::1', '::ffff:c000:201'])(
    'rejects DNS results containing a non-public address (%s) before requesting',
    async (address) => {
      lookup.mockResolvedValueOnce([
        { address: '93.184.216.34', family: 4 },
        { address, family: address.includes(':') ? 6 : 4 },
      ]);
      await expect(captureWebPage('https://example.org/article')).rejects.toThrow(/public address/);
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('accepts a public IPv6 literal', () => {
    expect(validateCaptureUrl('https://[2606:4700:4700::1111]/')).toBe('https://[2606:4700:4700::1111]/');
  });

  describe('headings stay semantic in real-world article markup', () => {
    const page = 'https://www.xda-developers.com/article';
    const headingsOf = (html: string, options?: { describeImages?: boolean }) =>
      htmlToMarkdown(html, page, new Map(), options)
        .split('\n')
        .filter((line) => /^#{1,6} /.test(line));

    it('keeps a heading wrapped in a link as a heading', () => {
      const headings = headingsOf('<h2><a href="#pdf-editing">PDF editing</a></h2><p>Body.</p>');
      expect(headings).toHaveLength(1);
      expect(headings[0].startsWith('## ')).toBe(true);
      expect(headings[0]).toContain('PDF editing');
    });

    it('does not lose a heading after a self-closing svg icon', () => {
      // Regression: the old strip regex read `<svg ... />` as an opener
      // and deleted everything up to the next `</svg>` — the article
      // heading in between vanished entirely.
      const headings = headingsOf(
        '<p>Intro.</p><svg viewBox="0 0 24 24" aria-hidden="true" /><h2>PDF editing</h2><p>Body.</p><svg><path d="M1"/></svg>',
      );
      expect(headings).toContain('## PDF editing');
    });

    it('keeps a heading after an unclosed anchor', () => {
      // Regression: an unclosed `<a>` swallowed the heading into link
      // text. A link spanning block content is malformed markup: the
      // blocks survive and the link is dropped.
      const headings = headingsOf(
        '<header><a href="https://example.org/share">Share<p>promo</p><h2>PDF editing</h2><p>Body.</p></header><a href="https://example.org/x">after</a>',
      );
      expect(headings).toContain('## PDF editing');
    });

    it('keeps a heading whose open tag has `>` inside a quoted attribute', () => {
      const headings = headingsOf('<h2 data-note="a > b">PDF editing</h2><p>Body.</p>');
      expect(headings).toContain('## PDF editing');
    });

    it('keeps a heading with a line break and an empty anchor on one line', () => {
      const headings = headingsOf('<h2><a id="pdf-editing"></a>PDF<br>editing</h2><p>Body.</p>');
      expect(headings).toContain('## PDF editing');
    });

    it('keeps a heading after an unclosed nav element', () => {
      const headings = headingsOf('<nav><a href="/x">Menu<h2>PDF editing</h2><p>Body.</p>');
      expect(headings).toContain('## PDF editing');
    });

    it('keeps an unclosed heading as a heading line', () => {
      const headings = headingsOf('<h2>PDF editing<p>Body.</p>');
      // The open tag alone still starts a `## ` line, as the old
      // converter did; the paragraph text follows on that line because
      // the heading never closes.
      expect(headings).toHaveLength(1);
      expect(headings[0].startsWith('## PDF editing')).toBe(true);
    });

    it('keeps bullets for list items without close tags', () => {
      const output = htmlToMarkdown('<ul><li>One<li>Two</ul>', page);
      expect(output).toContain('- One');
      expect(output).toContain('- Two');
    });

    it('keeps product-card headings and section headings together', () => {
      const headings = headingsOf(
        '<div class="card"><h5>iLovePDF</h5><p>A popular platform.</p></div><h2>File conversion</h2><p>Body.</p>',
      );
      expect(headings).toEqual(['##### iLovePDF', '## File conversion']);
    });
  });

  describe('captures that download no images', () => {
    it('describes images as text in Markdown, from alt text or the file name', () => {
      const output = htmlToMarkdown(
        '<p>Before.</p><img src="/chart.png" alt="Quarterly sales chart"><img src="/photos/hero-1234.png"><p>After.</p>',
        'https://example.org/page',
        new Map(),
        { describeImages: true },
      );
      expect(output).toContain('[Image: Quarterly sales chart]');
      expect(output).toContain('[Image: hero-1234.png]');
      expect(output).toContain('Before.');
      expect(output).toContain('After.');
    });

    it('still links downloaded images when descriptions are off', () => {
      const output = htmlToMarkdown(
        '<img src="/chart.png" alt="Quarterly sales chart">',
        'https://example.org/page',
        new Map([['https://example.org/chart.png', 'Web Assets/image-a1b2c3d4-1.png']]),
      );
      expect(output).toContain('![Quarterly sales chart](Web Assets/image-a1b2c3d4-1.png)');
    });

    it('replaces images with descriptions in HTML instead of downloading them', () => {
      expect(
        replaceImagesWithDescriptions(
          '<p>Before.</p><img src="/chart.png" alt="Quarterly sales chart"><img src="/photos/hero-1234.png"><p>After.</p>',
          'https://example.org/page',
        ),
      ).toBe('<p>Before.</p>[Image: Quarterly sales chart][Image: hero-1234.png]<p>After.</p>');
    });

    it('describes images in both saved forms and fetches no image', async () => {
      const { result, response, outgoing } = await beginCapture({ downloadImages: false });
      response.emit(
        'data',
        Buffer.from(
          '<title>Research</title><h1>Research</h1><img src="https://example.org/chart.png" alt="Quarterly sales chart"><img src="https://example.org/photos/hero-1234.png">',
        ),
      );
      response.emit('end');
      outgoing.emit('close');
      const settled = await result;
      expect(settled.images).toEqual([]);
      expect(settled.omittedImages).toBe(0);
      expect(request).toHaveBeenCalledTimes(1);
      expect(settled.markdown).toContain('[Image: Quarterly sales chart]');
      expect(settled.markdown).toContain('[Image: hero-1234.png]');
      expect(settled.html).toContain('Quarterly sales chart');
      expect(settled.html).toContain('hero-1234.png');
      expect(settled.html).not.toContain('<img');
    });

    it('names downloaded image references after the Web Assets folder and capture', async () => {
      const { result, response, outgoing } = await beginCapture();
      response.emit(
        'data',
        Buffer.from('<title>Research</title><h1>Research</h1><img src="https://example.org/photo.png" alt="Photo">'),
      );
      response.emit('end');
      outgoing.emit('close');
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      const [, imageCallback] = vi.mocked(request).mock.calls[1] as unknown as [
        RequestOptions,
        (response: IncomingMessage) => void,
      ];
      const imageResponse = Object.assign(new EventEmitter(), {
        statusCode: 200,
        headers: { 'content-type': 'image/png' },
      });
      imageCallback(imageResponse as unknown as IncomingMessage);
      imageResponse.emit('data', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      imageResponse.emit('end');
      outgoing.emit('close');
      const capture = await result;
      expect(capture.images).toHaveLength(1);
      expect(capture.markdown).toContain('![Photo](Web Assets/image-a1b2c3d4-1.png)');
      expect(capture.html).toContain('src="Web Assets/image-a1b2c3d4-1.png"');
    });
  });
});
