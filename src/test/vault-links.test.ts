// @vitest-environment node
import { access, chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVaultService } from '../../electron/vault/service';
import { buildVaultLinkIndex, parseMarkdownLinks } from '../../electron/vault/links';
import type { VaultEntry } from '../shared/types';

let temporaryDirectory = '';

afterEach(async () => {
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
});

describe('Markdown links', () => {
  it('parses wiki links and local Markdown links but ignores web links', () => {
    expect(
      parseMarkdownLinks(
        '[[Target note|label]] [Local](./Target.md) [Web](https://example.com)\n\n`[[inline]]`\n```md\n[[example]]\n```',
      ),
    ).toEqual([
      { target: 'Target note', isWiki: true },
      { target: './Target.md', isWiki: false },
    ]);
  });

  it('parses reference-style definitions as links, first definition wins', () => {
    expect(
      parseMarkdownLinks(
        '[Full][t] and [t][] and shortcut [t].\n\n[t]: ./Target.md "Title"\n[t]: ./Other.md\n[web]: https://example.com/page\n',
      ),
    ).toEqual([{ target: './Target.md', isWiki: false }]);
  });

  it('ignores fenced code and still parses definitions in CRLF notes', () => {
    expect(
      parseMarkdownLinks(
        '```\r\n[[Fenced]]\r\n[f]: ./Fenced.md\r\n```\r\n\r\n[g]: ./Target.md\r\n',
      ),
    ).toEqual([{ target: './Target.md', isWiki: false }]);
  });

  it('resolves a percent-encoded attachment link to the file with spaces and & in its name', () => {
    const entries: VaultEntry[] = [
      {
        name: 'Folder',
        path: 'Folder',
        kind: 'notebook',
        children: [
          { name: 'Start.md', path: 'Folder/Start.md', kind: 'note' },
          {
            name: 'BettyRubbleCertificate Of CompletionCert&456.pdf',
            path: 'Folder/BettyRubbleCertificate Of CompletionCert&456.pdf',
            kind: 'attachment',
          },
        ],
      },
    ];
    expect(
      buildVaultLinkIndex(
        [
          {
            path: 'Folder/Start.md',
            content:
              '[Certificate](BettyRubbleCertificate%20Of%20CompletionCert%26456.pdf)',
          },
        ],
        entries,
      ).links,
    ).toEqual([
      {
        sourcePath: 'Folder/Start.md',
        targetPath: 'Folder/BettyRubbleCertificate Of CompletionCert&456.pdf',
        targetTitle: 'BettyRubbleCertificate Of CompletionCert&456.pdf',
        resolved: true,
        attachment: true,
      },
    ]);
  });

  it('builds resolved backlinks and marks missing notes', () => {
    const entries: VaultEntry[] = [
      {
        name: 'Folder',
        path: 'Folder',
        kind: 'notebook',
        children: [
          { name: 'Start.md', path: 'Folder/Start.md', kind: 'note' },
          { name: 'Target.md', path: 'Folder/Target.md', kind: 'note' },
        ],
      },
    ];
    expect(
      buildVaultLinkIndex([{ path: 'Folder/Start.md', content: '[[Target]] [Missing](./No.md)' }], entries).links,
    ).toEqual([
      {
        sourcePath: 'Folder/Start.md',
        targetPath: 'Folder/Target.md',
        targetTitle: 'Target',
        resolved: true,
        attachment: false,
      },
      {
        sourcePath: 'Folder/Start.md',
        targetTitle: 'No.md',
        resolved: false,
        attachment: false,
        writtenTarget: './No.md',
        candidatePath: 'Folder/No.md',
      },
    ]);
  });

  it('indexes relative and wiki references in HTML notes across note formats', () => {
    const entries: VaultEntry[] = [
      { name: 'Page.html', path: 'Page.html', kind: 'note' },
      { name: 'Guide.md', path: 'Guide.md', kind: 'note' },
      { name: 'Image.png', path: 'Image.png', kind: 'attachment' },
    ];
    expect(
      buildVaultLinkIndex(
        [{ path: 'Page.html', content: '<a href="./Guide.md">Guide</a> <a href="./Image.png">image</a> [[Guide]]' }],
        entries,
      ).links,
    ).toMatchObject([
      { targetPath: 'Guide.md', resolved: true, attachment: false },
      { targetPath: 'Image.png', resolved: true, attachment: true },
      { targetPath: 'Guide.md', resolved: true, attachment: false },
    ]);
  });

  it('writes a readable link index and persists bookmark toggles in vault metadata', async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'a11y-link-index-'));
    const service = createVaultService(temporaryDirectory);
    await service.initialize();
    await service.createNote('Start.md');
    await service.saveNote('Start.md', '# Start\n\n[[Unresolved]]');
    await service.createNote('Existing.md');
    await expect(service.renameEntry('Start.md', 'Existing.md')).rejects.toThrow('already exists');
    await service.getLinkIndex();
    await expect(access(path.join(temporaryDirectory, '.a11ynotebook', 'links.json'))).resolves.toBeUndefined();
    expect(
      JSON.parse(await readFile(path.join(temporaryDirectory, '.a11ynotebook', 'links.json'), 'utf8')).links[0],
    ).toMatchObject({ targetTitle: 'Unresolved', resolved: false });
    expect(await service.toggleBookmark('Start.md')).toMatchObject([{ path: 'Start.md', title: 'Start' }]);
    expect(await service.getBookmarks()).toHaveLength(1);
    await service.renameEntry('Start.md', 'Renamed.md');
    expect(await service.getBookmarks()).toMatchObject([{ path: 'Renamed.md', title: 'Renamed' }]);
    expect(await service.toggleBookmark('Renamed.md')).toEqual([]);
    await service.toggleBookmark('Renamed.md');
    await rm(path.join(temporaryDirectory, 'Renamed.md'));
    expect(await service.getBookmarks()).toEqual([]);
  });

  it('indexes readable notes when another note cannot be read (Area F, 1.9.28 retest)', async () => {
    // The temp dir lives under the worktree, not os.tmpdir(): on this
    // machine a mode-000 file under /tmp stays readable to root, while
    // one under the worktree does not, so only the worktree placement
    // makes the unreadable-note probe bite.
    temporaryDirectory = await mkdtemp(path.join(process.cwd(), '.a11y-link-index-unreadable-'));
    const service = createVaultService(temporaryDirectory);
    await service.initialize();
    await service.createNote('Start.md', '# Start\n\n[[Target]]');
    await service.createNote('Target.md', '# Target\n');
    await service.createNote('Broken.md', '# Broken\n\n[[Target]]');
    // A cloud placeholder or corrupt file the app cannot read. Where
    // the runner can still read it (root on tmpfs), the index simply
    // includes both links; the readable note's link is listed either way.
    await chmod(path.join(temporaryDirectory, 'Broken.md'), 0o000);
    let unreadable = false;
    try {
      await readFile(path.join(temporaryDirectory, 'Broken.md'));
    } catch {
      unreadable = true;
    }
    try {
      const index = await service.getLinkIndex();
      expect(index.links.some((link) => link.sourcePath === 'Start.md' && link.targetPath === 'Target.md')).toBe(
        true,
      );
      if (unreadable) expect(index.links.some((link) => link.sourcePath === 'Broken.md')).toBe(false);
    } finally {
      await chmod(path.join(temporaryDirectory, 'Broken.md'), 0o600);
    }
  });
});
