export interface NoteTemplate {
  id: string;
  name: string;
  content: string;
  format?: 'markdown' | 'html';
}

/** Folder at the library root holding every template as an editable note. */
export const TEMPLATES_FOLDER = 'Templates';

/**
 * Built-in templates not yet present as notes in the Templates folder.
 * Matching is by template name (without extension, case-insensitive), so
 * a built-in the user renamed or moved out stays missing, and one they
 * deleted stays deleted once the seeding marker is set.
 */
export function missingBuiltInTemplates(templatePaths: string[]): NoteTemplate[] {
  const present = new Set(
    templatePaths
      .filter((path) => path.startsWith(`${TEMPLATES_FOLDER}/`))
      .map((path) =>
        path
          .slice(TEMPLATES_FOLDER.length + 1)
          .replace(/\.(?:md|html|htm|txt)$/i, '')
          .toLowerCase(),
      ),
  );
  return BUILT_IN_TEMPLATES.filter((template) => !present.has(template.name.toLowerCase()));
}

/** The display name of a template file: its file name without the extension. */
export function templateDisplayName(name: string): string {
  return name.replace(/\.(?:md|html|htm|txt)$/i, '');
}

/**
 * The folder a template lives in, as a library-relative path
 * ("Templates" or "Templates/Work"), or null when the path is not a
 * template. Nested templates list flat in the Templates view, so this
 * path is spoken with the template's name to tell same-named templates
 * in different sub-folders apart.
 */
export function templateFolderPath(path: string): string | null {
  if (!path.startsWith(`${TEMPLATES_FOLDER}/`)) return null;
  return path.split('/').slice(0, -1).join('/');
}

export interface TemplateEntryLike {
  path: string;
  name: string;
  kind: string;
}

/**
 * Every template in a flattened entry list: a note under the Templates
 * folder that is not a cognitive-tool asset. Built-in templates are
 * ordinary files in that folder once seeded, so they are included with
 * no special casing, and nested templates are included flat. Sorted by
 * folder path, then name, so the order is stable by ear. Provenance is
 * deliberately not required (a cloud-sync replacement drops the origin
 * record; the file is still a template).
 */
export function listTemplateEntries<T extends TemplateEntryLike>(
  entries: readonly T[],
  isAsset: (path: string) => boolean = () => false,
): T[] {
  return entries
    .filter((entry) => entry.kind === 'note' && templateFolderPath(entry.path) !== null && !isAsset(entry.path))
    .sort((a, b) => {
      const folderOrder = (templateFolderPath(a.path) ?? '').localeCompare(templateFolderPath(b.path) ?? '');
      return folderOrder !== 0
        ? folderOrder
        : templateDisplayName(a.name).localeCompare(templateDisplayName(b.name));
    });
}

/**
 * What a template's button in the Templates view says: the name, the
 * type, and — for a template in a sub-folder — its folder path.
 */
export function templateButtonLabel(entry: TemplateEntryLike): string {
  const folder = templateFolderPath(entry.path);
  const nested = folder !== null && folder !== TEMPLATES_FOLDER;
  return `${templateDisplayName(entry.name)} — Template${nested ? ` — ${folder}` : ''}`;
}

/** Whether a template with this name already exists in the Templates folder. */
export function templateNameExists(templatePaths: string[], name: string): boolean {
  const wanted = name.trim().toLowerCase();
  return templatePaths.some(
    (path) =>
      path.startsWith(`${TEMPLATES_FOLDER}/`) &&
      path
        .slice(TEMPLATES_FOLDER.length + 1)
        .replace(/\.(?:md|html|htm|txt)$/i, '')
        .toLowerCase() === wanted,
  );
}

export interface TemplateContext {
  notebook: string;
}

export interface ExpandedTemplate {
  content: string;
  cursor: number;
}

export const BUILT_IN_TEMPLATES: NoteTemplate[] = [
  {
    id: 'daily',
    name: 'Daily',
    content: '# {{title}}\n\n{{date}} · {{weekday}}\n\n## Priorities\n\n- [ ] {{cursor}}\n\n## Notes\n\n',
  },
  {
    id: 'meeting',
    name: 'Meeting',
    content:
      '# {{title}}\n\nDate: {{date}}\nTime: {{time}}\n\n## Attendees\n\n{{cursor}}\n\n## Agenda\n\n- \n\n## Decisions\n\n\n## Action items\n\n- [ ] \n',
  },
  {
    id: 'project',
    name: 'Project',
    content:
      '# {{title}}\n\nNotebook: {{notebook}}\nCreated: {{date}}\n\n## Goal\n\n{{cursor}}\n\n## Milestones\n\n- [ ] \n\n## Resources\n\n',
  },
  {
    id: 'reading',
    name: 'Reading',
    content:
      '# {{title}}\n\nDate: {{date}}\n\n## Source\n\n{{cursor}}\n\n## Summary\n\n\n## Key ideas\n\n- \n\n## Questions\n\n',
  },
  {
    id: 'lecture',
    name: 'Lecture',
    content: '# {{title}}\n\nDate: {{date}}\n\n## Topic\n\n{{cursor}}\n\n## Notes\n\n\n## Review questions\n\n- \n',
  },
];

/**
 * The filled-in text for the one auto-filled placeholder, {{notebook}}.
 * Shared by expandTemplate() and by the template reading-view preview,
 * so a preview shows exactly what a filled copy would fill in. Every
 * other placeholder stays literal and renders as a fillable field.
 */
export function knownPlaceholderValues(context: TemplateContext): Record<string, string> {
  return {
    notebook: context.notebook,
  };
}

/** Expand the {{notebook}} placeholder in a single pass; every other placeholder remains literal. */
export function expandTemplate(template: string, context: TemplateContext): ExpandedTemplate {
  const values = knownPlaceholderValues(context);
  let content = '';
  let previous = 0;
  for (const match of template.matchAll(/\{\{(notebook)\}\}/g)) {
    content += template.slice(previous, match.index);
    content += values[match[1]];
    previous = match.index + match[0].length;
  }
  content += template.slice(previous);
  // No placeholder positions the editing cursor any more: a note
  // created from a template opens with the cursor at the end.
  return { content, cursor: content.length };
}

export function validateNoteTitle(title: string): string | null {
  const trimmed = title.trim();
  if (!trimmed) return 'Enter a note title.';
  if (
    /[/\\<>:"|?*]/.test(trimmed) ||
    Array.from(trimmed).some((character) => character.charCodeAt(0) < 32) ||
    /[. ]$/.test(title) ||
    trimmed === '.' ||
    trimmed === '..'
  ) {
    return 'Use a file name without path separators, reserved characters, or a trailing dot or space.';
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(trimmed)) {
    return 'This file name is reserved. Choose another title.';
  }
  if (trimmed.length > 200) return 'Use a title of 200 characters or fewer.';
  return null;
}

export function templateNotePath(
  notebookPath: string,
  title: string,
  format: 'markdown' | 'html' = 'markdown',
): string {
  const error = validateNoteTitle(title);
  if (error) throw new Error(error);
  const trimmedTitle = title.trim();
  const existingExtension = trimmedTitle.match(/\.(md|html)$/i)?.[0];
  const base = existingExtension ? trimmedTitle.slice(0, -existingExtension.length) : trimmedTitle;
  const extension = format === 'html' ? '.html' : '.md';
  const filename = `${base}${existingExtension?.toLowerCase() === extension ? existingExtension : extension}`;
  return notebookPath ? `${notebookPath.replace(/\/$/, '')}/${filename}` : filename;
}
