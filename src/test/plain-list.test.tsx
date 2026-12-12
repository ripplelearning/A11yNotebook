import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRef } from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ContentsScreen from '../renderer/features/screens/ContentsScreen';
import FavoritesScreen from '../renderer/features/favorites/FavoritesScreen';
import TemplatesScreen from '../renderer/features/templates/TemplatesScreen';
import type { VaultFavorite } from '../shared/types';

/**
 * Bullets in front of buttons and links (1.9.37 retest: "Remove all
 * bullets in front of buttons or links"; Dec 11, 2026 decisions:
 * buttons/links only, numbers too, list announcements kept). The
 * shared mechanism is the `plain-list` class plus role="list": CSS
 * removes the marker box Chromium would otherwise expose to the
 * accessibility tree, and the role keeps "list, N items" and item
 * positions announced. jsdom computes no markers, so the rendered
 * assertions check class/role/semantics, the source audit checks
 * every list surface in the renderer is either plain-list or a
 * deliberate text/authored exclusion, and the E2E spec checks the
 * computed list-style in Chromium.
 */

const favorite: VaultFavorite = {
  id: 'fav-1',
  path: 'Research/Plan.md',
  kind: 'note',
  name: 'Plan',
  shortcut: 'Alt+1',
  order: 0,
  created: '2026-12-08T00:00:00.000Z',
};

describe('plain lists of buttons', () => {
  it('Favorites keeps list semantics with no marker class missing', () => {
    render(
      <FavoritesScreen
        title="Favorites in Study"
        favorites={[favorite]}
        hasLibrary
        headingRef={createRef<HTMLHeadingElement>()}
        onOpen={() => undefined}
        onManage={() => undefined}
      />,
    );
    const list = screen.getByRole('list');
    expect(list).toHaveClass('plain-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByRole('button', { name: /Plan/ })).toBeInTheDocument();
  });

  it('Contents keeps list semantics with no marker class missing', () => {
    render(
      <ContentsScreen
        vault={{ path: '/study', name: 'Study', entries: [] }}
        entries={[]}
        favoriteCount={0}
        templateCount={2}
        onNavigate={() => undefined}
      />,
    );
    const list = screen.getByRole('list');
    expect(list).toHaveClass('plain-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).getByRole('button', { name: 'Templates (2)' })).toBeInTheDocument();
  });

  it('Templates keeps list semantics with no marker class missing', () => {
    render(
      <TemplatesScreen
        title="Templates in Study"
        templates={[
          { path: 'Templates/Plan.md', name: 'Plan', kind: 'note' },
        ]}
        hasLibrary
        headingRef={createRef<HTMLHeadingElement>()}
        onCreate={() => undefined}
        onNewFromTemplate={() => undefined}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Templates in Study' })).toBeInTheDocument();
    const list = screen.getByRole('list');
    expect(list).toHaveClass('plain-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByRole('button', { name: /Plan/ })).toBeInTheDocument();
  });
});

/**
 * Lists that deliberately keep their markers: text-only app lists and
 * authored content, per "buttons and links only — text lists in
 * notes and the guide keep their bullets". Each entry matches the
 * source right after the list tag. A new button/link list that is
 * neither plain-list nor listed here fails the audit below, so new
 * surfaces inherit the mechanism instead of reintroducing bullets.
 */
const MARKER_LISTS: { file: string; after: string; reason: string }[] = [
  { file: 'TutorialDialog.tsx', after: '{section.items.map', reason: 'tutorial text list' },
  { file: 'AppleSyncSection.tsx', after: '{result.conflicts.map', reason: 'conflict titles, text only' },
  { file: 'GoogleSyncSection.tsx', after: '{result.conflicts.map', reason: 'conflict titles, text only' },
  { file: 'OutlookSyncSection.tsx', after: '{result.conflicts.map', reason: 'conflict titles, text only' },
  { file: 'DocumentReader.tsx', after: '{unsupportedFields.map', reason: 'unsupported fields, text only' },
  { file: 'TaskProgressSummaries.tsx', after: '{summaries.map', reason: 'progress text, no controls' },
  { file: 'PasteOrphanDialog.tsx', after: '{files.map', reason: 'orphan file names, text only' },
  { file: 'ThesaurusDialog.tsx', after: '{meaning.definitions.map', reason: 'numbered definitions, text only' },
  { file: 'RichTextEditor.tsx', after: '<li data-a11y-task-id', reason: 'authored note content' },
];

function rendererSources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return rendererSources(full);
    return full.endsWith('.tsx') ? [full] : [];
  });
}

describe('plain-list source audit', () => {
  it('every renderer list is plain-list, a listbox, or a deliberate marker list', () => {
    const root = path.join(process.cwd(), 'src', 'renderer');
    const offenders: string[] = [];
    let plainCount = 0;
    for (const file of rendererSources(root)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<(ul|ol)\b[^>]*>/g)) {
        const tag = match[0];
        const after = source.slice(match.index, match.index + 240);
        if (tag.includes('plain-list')) {
          plainCount += 1;
          if (!after.includes('role="list"')) {
            offenders.push(`${path.relative(root, file)}: plain-list without role="list": ${tag}`);
          }
          continue;
        }
        if (tag.includes('role="listbox"')) continue;
        const allowed = MARKER_LISTS.some(
          (entry) => file.endsWith(entry.file) && after.includes(entry.after),
        );
        if (!allowed) {
          offenders.push(`${path.relative(root, file)}: unclassified list: ${tag}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    // The sweep covers the ~20 button/link surfaces from the prep
    // inventory; a drop means a surface lost the class.
    expect(plainCount).toBeGreaterThanOrEqual(31);
  });

  it('the plain-list CSS removes markers without a global list reset', () => {
    const css = readFileSync(path.join(process.cwd(), 'src', 'renderer', 'styles.css'), 'utf8');
    const plain = css.match(/\.plain-list\s*\{([^}]*)\}/);
    expect(plain?.[1]).toContain('list-style: none');
    // No global ul/ol reset: authored note and guide lists keep markers.
    expect(css).not.toMatch(/(^|\n)\s*(ul|ol)\s*\{/);
  });
});
