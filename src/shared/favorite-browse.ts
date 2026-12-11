import { assetTypes, createAssetRegistry } from './assets';
import {
  addedToFavoritesMessage,
  favoriteTypeLabel,
  nextAvailableFavoriteShortcut,
  nextFavoriteOrder,
} from './favorites';
import { templateDisplayName, listTemplateEntries } from './templates';
import type { VaultEntry, VaultFavorite } from './types';

/**
 * The "Add Favorite…" browse dialog's inventory: everything in the
 * library that can be a favorite, grouped by type in the order the
 * dialog lists them. Classification mirrors the rest of the app:
 * templates are exactly what `listTemplateEntries` returns (the
 * Templates screen's definition, built-ins included, nested flat),
 * cognitive-tool assets resolve through the asset registry (so a Grid
 * is a `.grid.md` and a flashcard deck a `.cards.md`, with the short
 * type names "Grid" and "Flashcards"), and everything else follows
 * the library scan's kind. The Templates folder itself is a notebook,
 * as it is in the Notebooks grid.
 */

const assetRegistry = createAssetRegistry(assetTypes);

export interface FavoriteBrowseItem {
  path: string;
  kind: VaultFavorite['kind'];
  /** The favorite's default name, with the full compound extension stripped. */
  name: string;
  /** Short type name spoken with the item: "Note", "Template", "Grid", … */
  typeLabel: string;
  /**
   * The checkbox label: name, type, and folder ("Plan — Note —
   * Research", "Deck — Flashcards — Library root"), so same-named
   * items in different folders tell apart by ear. When even that
   * collides (Plan.md and Plan.txt in one folder), the full path is
   * appended in parentheses.
   */
  label: string;
  assetType?: string;
}

export interface FavoriteBrowseGroup {
  heading: string;
  items: FavoriteBrowseItem[];
}

const GROUP_HEADINGS = [
  'Notebooks',
  'Notes',
  'Files',
  'Links',
  'Webpages',
  'Templates',
  'Cognitive tools',
] as const;

type GroupHeading = (typeof GROUP_HEADINGS)[number];

/**
 * A favorite's default name for a browse item: the file name with its
 * full extension stripped — compound extensions first, so a deck is
 * "Deck", never "Deck.cards", and a captured webpage is its title,
 * never "Article.webpage". Notebooks keep their name as-is.
 */
export function favoriteBrowseName(entry: VaultEntry): string {
  if (entry.kind === 'notebook') return entry.name;
  // One extension comes off, never two: "my.note.md" is "my.note".
  const compound = entry.name
    .replace(/\.(?:cards|grid|outline)\.md$/i, '')
    .replace(/\.mindmap\.json$/i, '')
    .replace(/\.webpage\.html?$/i, '');
  const stripped =
    compound !== entry.name ? compound : entry.name.replace(/\.[^.]+$/, '');
  return stripped.trim() ? stripped : entry.name;
}

function folderLabel(path: string): string {
  const folder = path.split('/').slice(0, -1).join('/');
  return folder || 'Library root';
}

/**
 * Every favorite-able entry, grouped by type. All seven groups are
 * returned in dialog order, empty ones included; the dialog renders
 * only the groups that have items. Items sort by folder, then name,
 * then path, so the order is stable by ear.
 */
export function groupFavoriteBrowseEntries(entries: readonly VaultEntry[]): FavoriteBrowseGroup[] {
  const templatePaths = new Set(
    listTemplateEntries(entries, (path) => Boolean(assetRegistry.resolve(path))).map((entry) => entry.path),
  );
  const byHeading = new Map<GroupHeading, FavoriteBrowseItem[]>(
    GROUP_HEADINGS.map((heading) => [heading, []]),
  );
  for (const entry of entries) {
    const asset = entry.kind === 'notebook' ? undefined : assetRegistry.resolve(entry.path);
    let heading: GroupHeading;
    let typeLabel: string;
    let name: string;
    if (entry.kind === 'notebook') {
      heading = 'Notebooks';
      typeLabel = 'Notebook';
      name = entry.name;
    } else if (asset) {
      heading = 'Cognitive tools';
      typeLabel = favoriteTypeLabel({ kind: entry.kind, assetType: asset.id });
      name = favoriteBrowseName(entry);
    } else if (templatePaths.has(entry.path)) {
      heading = 'Templates';
      typeLabel = 'Template';
      name = templateDisplayName(entry.name);
    } else if (entry.kind === 'note') {
      heading = 'Notes';
      typeLabel = 'Note';
      name = favoriteBrowseName(entry);
    } else if (entry.kind === 'attachment') {
      heading = 'Files';
      typeLabel = 'File';
      name = favoriteBrowseName(entry);
    } else if (entry.kind === 'link') {
      heading = 'Links';
      typeLabel = 'Link';
      name = favoriteBrowseName(entry);
    } else {
      heading = 'Webpages';
      typeLabel = 'Webpage';
      name = favoriteBrowseName(entry);
    }
    byHeading.get(heading)!.push({
      path: entry.path,
      kind: entry.kind,
      name,
      typeLabel,
      label: `${name} — ${typeLabel} — ${folderLabel(entry.path)}`,
      ...(asset ? { assetType: asset.id } : {}),
    });
  }
  const groups = GROUP_HEADINGS.map((heading) => ({
    heading,
    items: byHeading
      .get(heading)!
      .sort(
        (a, b) =>
          folderLabel(a.path).localeCompare(folderLabel(b.path)) ||
          a.name.localeCompare(b.name) ||
          a.path.localeCompare(b.path),
      ),
  }));
  // A label shared by two items gains the full path, so the checkbox
  // names stay unique and tell the items apart.
  const labelCounts = new Map<string, number>();
  for (const group of groups) {
    for (const item of group.items) labelCounts.set(item.label, (labelCounts.get(item.label) ?? 0) + 1);
  }
  for (const group of groups) {
    for (const item of group.items) {
      if ((labelCounts.get(item.label) ?? 0) > 1) item.label = `${item.label} (${item.path})`;
    }
  }
  return groups;
}

export interface StagedBrowseFavorites {
  /** The staged list with the new favorites appended. */
  next: VaultFavorite[];
  /** The announcement for the Manage dialog's live region. */
  announcement: string;
}

/**
 * Stage browse selections into the Manage dialog's list: each item, in
 * the order given (group order, then the group's sort), is
 * auto-assigned the lowest free shortcut slot against the growing
 * staged list — the same rule as every other add — so the slot shows
 * in its row and can be changed or cleared before Apply. Items already
 * in the staged list are skipped. Nothing is saved here; Apply in
 * Manage Favorites is what writes, and Cancel discards these rows
 * with the rest of the staged edits.
 */
export function stageBrowseFavorites(
  staged: readonly VaultFavorite[],
  items: readonly FavoriteBrowseItem[],
  makeId: () => string,
  now: () => string,
): StagedBrowseFavorites {
  const next = [...staged];
  const messages: string[] = [];
  for (const item of items) {
    if (next.some((favorite) => favorite.path === item.path)) continue;
    const shortcut = nextAvailableFavoriteShortcut(next);
    next.push({
      id: makeId(),
      path: item.path,
      kind: item.kind,
      name: item.name,
      ...(shortcut ? { shortcut } : {}),
      ...(item.assetType ? { assetType: item.assetType } : {}),
      order: nextFavoriteOrder(next),
      created: now(),
    });
    messages.push(addedToFavoritesMessage(item.name, shortcut));
  }
  return {
    next,
    announcement: messages.length ? `${messages.join(' ')} Choose Apply to save.` : '',
  };
}
