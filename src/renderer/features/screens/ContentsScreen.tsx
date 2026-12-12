import type { RefObject } from 'react';
import type { VaultEntry, VaultInfo } from '../../../shared/types';

type ScreenId = 'libraries' | 'notebooks' | 'notes-files' | 'favorites' | 'templates';

interface ContentsScreenProps {
  vault: VaultInfo | null;
  entries: readonly VaultEntry[];
  favoriteCount: number;
  templateCount: number;
  onNavigate: (screen: ScreenId) => void;
  /**
   * The view heading, focused when the Contents view opens from the
   * keyboard (Ctrl+0): the heading mounts with the view, so its name
   * is never the previous view's name, unlike the tab panel's
   * aria-label, which changes in the same commit as the focus move
   * and can be announced stale by the screen reader.
   */
  headingRef?: RefObject<HTMLHeadingElement>;
}

function flatten(entries: readonly VaultEntry[]): VaultEntry[] {
  return entries.flatMap((entry) => [entry, ...flatten(entry.children ?? [])]);
}

export default function ContentsScreen({
  vault,
  entries,
  favoriteCount,
  templateCount,
  onNavigate,
  headingRef,
}: ContentsScreenProps) {
  const items = flatten(entries);
  const sections: { id: ScreenId; label: string; count: number }[] = [
    { id: 'libraries', label: 'Libraries', count: vault ? 1 : 0 },
    { id: 'notebooks', label: 'Notebooks', count: items.filter((entry) => entry.kind === 'notebook').length },
    {
      id: 'notes-files',
      label: 'Notes & Files',
      count: items.filter((entry) => entry.kind !== 'notebook').length,
    },
    { id: 'favorites', label: 'Favorites', count: favoriteCount },
    { id: 'templates', label: 'Templates', count: templateCount },
  ];

  return (
    <section aria-labelledby="contents-heading">
      <h2 id="contents-heading" ref={headingRef} tabIndex={-1}>
        {vault ? `Contents in ${vault.name}` : 'Contents'}
      </h2>
      <p>{vault ? `Current library: ${vault.name}` : 'No library is open.'}</p>
      <ul className="plain-list" role="list">
        {sections.map((section) => (
          <li key={section.id}>
            <button type="button" onClick={() => onNavigate(section.id)}>
              {section.label} ({section.count})
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
