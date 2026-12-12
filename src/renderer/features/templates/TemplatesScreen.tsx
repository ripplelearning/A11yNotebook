import type { RefObject } from 'react';
import type { VaultEntry } from '../../../shared/types';
import { templateButtonLabel } from '../../../shared/templates';

interface TemplatesScreenProps {
  title: string;
  templates: VaultEntry[];
  hasLibrary: boolean;
  headingRef: RefObject<HTMLHeadingElement>;
  onCreate: (template: VaultEntry) => void;
  onNewFromTemplate: () => void;
}

/**
 * The Templates view (Ctrl+9): every template in the library, built-ins
 * included, listed flat with a nested template's folder path spoken.
 * Activating a template creates a new note from it (the same as opening
 * a template favorite); "Edit template" on its context menu opens the
 * template itself. Each button carries the tree-note context markers,
 * so Shift+F10 / the Applications key opens the usual item menu
 * (favorite, rename, move, delete) with "Edit template" added. The
 * markup mirrors the Favorites view's list of buttons.
 */
export default function TemplatesScreen({
  title,
  templates,
  hasLibrary,
  headingRef,
  onCreate,
  onNewFromTemplate,
}: TemplatesScreenProps) {
  return (
    <section aria-labelledby="templates-heading">
      <h1 ref={headingRef} tabIndex={-1} id="templates-heading">
        {title}
      </h1>
      {!hasLibrary ? (
        <p>Open a library before using Templates.</p>
      ) : templates.length === 0 ? (
        <p>
          No templates yet. Save a note as a template, or wait for the built-in templates to appear in the Templates
          folder.
        </p>
      ) : (
        <ul className="plain-list" role="list">
          {templates.map((template) => (
            <li key={template.path}>
              <button
                type="button"
                data-context="tree-note"
                data-path={template.path}
                onClick={() => onCreate(template)}
              >
                {templateButtonLabel(template)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={onNewFromTemplate} disabled={!hasLibrary}>
        New note from template
      </button>
    </section>
  );
}
