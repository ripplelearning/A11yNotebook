import { cognitiveAssetInfoForPath } from './assets';

/**
 * The "import as" choice: what a pasted or imported file becomes in the
 * library. A note is an editable Markdown, HTML, or plain-text note; a
 * file is the original kept as a managed file; a spreadsheet opens in
 * the spreadsheet editor; anything else is kept as it is. The choice is
 * offered at paste and import time, and only the types that change the
 * stored result are offered — a plain-text file, for example, is a note
 * either way, so it asks nothing.
 */

/** The four things a file can be imported as. */
export type ImportAsType = 'note' | 'file' | 'spreadsheet' | 'other';

/** One import-as choice: its type, label, what it does, and the stored extension. */
export interface ImportAsOption {
  type: ImportAsType;
  label: string;
  description: string;
  extension: string;
}

export function isImportAsType(value: unknown): value is ImportAsType {
  return value === 'note' || value === 'file' || value === 'spreadsheet' || value === 'other';
}

function sourceExtension(sourceName: string): string {
  const match = /\.([^./\\]+)$/.exec(sourceName.trim());
  return match ? `.${match[1].toLowerCase()}` : '';
}

const fileOption = (extension: string, description: string): ImportAsOption => ({
  type: 'file',
  label: 'File',
  description,
  extension,
});

const noteOption = (extension: string, description: string): ImportAsOption => ({
  type: 'note',
  label: 'Note',
  description,
  extension,
});

const spreadsheetOption = (extension: string, description: string): ImportAsOption => ({
  type: 'spreadsheet',
  label: 'Spreadsheet',
  description,
  extension,
});

const otherOption = (extension: string): ImportAsOption => ({
  type: 'other',
  label: 'Other',
  description: 'Keep the file as it is.',
  extension,
});

/**
 * The import-as choices for a source file name, in display order. The
 * first is the default: today's automatic conversion, so accepting the
 * dialog unchanged imports exactly as before. When only one type
 * applies, the dialog asks nothing and imports that way.
 */
export function importAsOptions(sourceName: string): ImportAsOption[] {
  // A cognitive tool keeps its whole compound extension and its type:
  // "Plan.grid.md" imports as a Grid, never as a note named "Plan.grid".
  const asset = cognitiveAssetInfoForPath(sourceName.trim());
  if (asset) {
    return [
      {
        type: 'other',
        label: asset.typeLabel,
        description: `Keep it as a cognitive tool: it opens as ${asset.typeLabel} in Cognitive Tools.`,
        extension: asset.extension,
      },
    ];
  }
  const extension = sourceExtension(sourceName);
  switch (extension) {
    case '.docx':
      return [
        fileOption('.docx', 'Keep the Word document as a file. It opens in the document reader.'),
        noteOption('.txt', 'Extract the document text into an editable text note. Formatting is not kept.'),
      ];
    case '.doc':
      return [
        noteOption('.txt', 'The document text becomes an editable text note. Formatting is not kept.'),
        fileOption('.doc', 'Keep the original Word document as a file in the library.'),
      ];
    case '.rtf':
      return [
        noteOption('.html', 'Import as a formatted note you can read and edit.'),
        fileOption('.rtf', 'Keep the original RTF file as a file in the library.'),
      ];
    case '.csv':
      return [
        spreadsheetOption('.csv', 'Import as a spreadsheet you can open and edit.'),
        noteOption('.txt', 'Import the file contents as an editable text note.'),
      ];
    case '.xlsx':
    case '.ods':
    case '.xls':
    case '.a11ysheet':
      return [spreadsheetOption(extension, 'Import as a spreadsheet you can open and edit.')];
    case '.md':
    case '.html':
    case '.htm':
    case '.txt':
      return [noteOption(extension, 'Import as a note you can read and edit.')];
    case '.pdf':
    case '.epub':
    case '.pptx':
    case '.odp':
      return [fileOption(extension, 'Keep the file as it is in the library.')];
    default:
      return [otherOption(extension)];
  }
}

/** The default import-as type for a source file name: today's automatic conversion. */
export function defaultImportAs(sourceName: string): ImportAsType {
  return importAsOptions(sourceName)[0].type;
}
