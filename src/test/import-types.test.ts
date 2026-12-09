import { describe, expect, it } from 'vitest';
import { defaultImportAs, importAsOptions, isImportAsType } from '../shared/import-types';

describe('import-as choices', () => {
  it('defaults a Word document to a file and offers a text note', () => {
    const options = importAsOptions('Report.docx');
    expect(options.map((option) => option.type)).toEqual(['file', 'note']);
    expect(options[0].extension).toBe('.docx');
    expect(options[1].extension).toBe('.txt');
    expect(defaultImportAs('Report.docx')).toBe('file');
  });

  it('defaults a legacy Word document to a note and offers the file', () => {
    const options = importAsOptions('Letter.doc');
    expect(options.map((option) => option.type)).toEqual(['note', 'file']);
    expect(options[0].extension).toBe('.txt');
    expect(options[1].extension).toBe('.doc');
    expect(defaultImportAs('Letter.doc')).toBe('note');
  });

  it('defaults RTF to a note and offers the file', () => {
    const options = importAsOptions('Letter.rtf');
    expect(options.map((option) => option.type)).toEqual(['note', 'file']);
    expect(options[0].extension).toBe('.html');
    expect(options[1].extension).toBe('.rtf');
    expect(defaultImportAs('Letter.rtf')).toBe('note');
  });

  it('defaults a CSV file to a spreadsheet and offers a text note', () => {
    const options = importAsOptions('Data.csv');
    expect(options.map((option) => option.type)).toEqual(['spreadsheet', 'note']);
    expect(options[0].extension).toBe('.csv');
    expect(options[1].extension).toBe('.txt');
    expect(defaultImportAs('Data.csv')).toBe('spreadsheet');
  });

  it('offers only the single type that applies for notes, spreadsheets, files, and other files', () => {
    expect(importAsOptions('Notes.txt').map((option) => option.type)).toEqual(['note']);
    expect(importAsOptions('Guide.md').map((option) => option.type)).toEqual(['note']);
    expect(importAsOptions('Page.html').map((option) => option.type)).toEqual(['note']);
    expect(importAsOptions('Budget.xlsx').map((option) => option.type)).toEqual(['spreadsheet']);
    expect(importAsOptions('Budget.ods').map((option) => option.type)).toEqual(['spreadsheet']);
    expect(importAsOptions('Budget.a11ysheet').map((option) => option.type)).toEqual(['spreadsheet']);
    expect(importAsOptions('Paper.pdf').map((option) => option.type)).toEqual(['file']);
    expect(importAsOptions('Book.epub').map((option) => option.type)).toEqual(['file']);
    expect(importAsOptions('Deck.pptx').map((option) => option.type)).toEqual(['file']);
    expect(importAsOptions('Photo.png').map((option) => option.type)).toEqual(['other']);
    expect(importAsOptions('Song.mp3').map((option) => option.type)).toEqual(['other']);
    expect(importAsOptions('Map.mindmap.json').map((option) => option.type)).toEqual(['other']);
  });

  it('matches extensions case-insensitively and keeps the source extension on single-type files', () => {
    const options = importAsOptions('REPORT.DOCX');
    expect(options.map((option) => option.type)).toEqual(['file', 'note']);
    expect(importAsOptions('Data.CSV')[0].extension).toBe('.csv');
    expect(importAsOptions('Paper.PDF')[0].extension).toBe('.pdf');
  });

  it('every offered choice carries a label, a description, and a distinct stored extension', () => {
    for (const name of [
      'Report.docx',
      'Letter.doc',
      'Letter.rtf',
      'Data.csv',
      'Notes.txt',
      'Budget.xlsx',
      'Paper.pdf',
      'Photo.png',
    ]) {
      const options = importAsOptions(name);
      expect(options.length).toBeGreaterThan(0);
      expect(new Set(options.map((option) => option.extension)).size).toBe(options.length);
      for (const option of options) {
        expect(option.label).toBeTruthy();
        expect(option.description).toBeTruthy();
        expect(option.extension.startsWith('.')).toBe(true);
      }
    }
  });

  it('recognizes only the four import-as types', () => {
    expect(isImportAsType('note')).toBe(true);
    expect(isImportAsType('file')).toBe(true);
    expect(isImportAsType('spreadsheet')).toBe(true);
    expect(isImportAsType('other')).toBe(true);
    expect(isImportAsType('document')).toBe(false);
    expect(isImportAsType(undefined)).toBe(false);
  });
});
