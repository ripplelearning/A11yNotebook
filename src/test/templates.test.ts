import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_TEMPLATES,
  expandTemplate,
  missingBuiltInTemplates,
  templateNameExists,
  templateNotePath,
  validateNoteTitle,
} from '../shared/templates';

describe('template expansion', () => {
  it('expands only the notebook placeholder and leaves the rest as fillable markers', () => {
    const expanded = expandTemplate('{{title}} {{date}} {{time}} {{weekday}} {{notebook}} {{cursor}}hello', {
      notebook: 'Work',
    });
    expect(expanded.content).toBe('{{title}} {{date}} {{time}} {{weekday}} Work {{cursor}}hello');
    expect(expanded.cursor).toBe(expanded.content.length);
  });

  it('leaves unknown tokens and former placeholders literal', () => {
    const expanded = expandTemplate('{{title}} {{unknown}} {{cursor}}a{{cursor}}b', { notebook: '' });
    expect(expanded.content).toBe('{{title}} {{unknown}} {{cursor}}a{{cursor}}b');
    expect(expanded.cursor).toBe(expanded.content.length);
  });

  it('uses end-of-content for the cursor and textarea UTF-16 offsets', () => {
    expect(expandTemplate('😀{{cursor}}x', { notebook: '' }).cursor).toBe(13);
    expect(expandTemplate('hello', { notebook: '' })).toEqual({ content: 'hello', cursor: 5 });
  });

  it('provides all five built-in templates with the notebook expanded and the rest as fields', () => {
    expect(BUILT_IN_TEMPLATES.map((template) => template.name)).toEqual([
      'Daily',
      'Meeting',
      'Project',
      'Reading',
      'Lecture',
    ]);
    for (const template of BUILT_IN_TEMPLATES) {
      const expanded = expandTemplate(template.content, { notebook: 'Work' });
      expect(expanded.content).not.toContain('{{notebook}}');
      expect(expanded.content).toContain('{{title}}');
      expect(expanded.content).toContain('{{cursor}}');
      expect(expanded.cursor).toBe(expanded.content.length);
    }
    expect(
      expandTemplate(BUILT_IN_TEMPLATES.find((template) => template.id === 'project')!.content, {
        notebook: 'Work',
      }).content,
    ).toContain('Notebook: Work');
  });
});

describe('template note file names', () => {
  it.each([
    '',
    ' ',
    '../escape',
    'a\\b',
    'bad:title',
    'CON',
    'nul.md',
    'COM1.txt',
    'trailing.',
    'trailing ',
    'bad\u0000name',
  ])('rejects %j', (title) => {
    expect(validateNoteTitle(title)).not.toBeNull();
    expect(() => templateNotePath('Work', title)).toThrow();
  });

  it('appends a Markdown extension only when needed', () => {
    expect(templateNotePath('Work', 'Idea')).toBe('Work/Idea.md');
    expect(templateNotePath('Work/', 'Idea.MD')).toBe('Work/Idea.MD');
    expect(templateNotePath('', 'Idea.md')).toBe('Idea.md');
    expect(validateNoteTitle('日本語 notes')).toBeNull();
    expect(validateNoteTitle('x'.repeat(201))).not.toBeNull();
  });
});

describe('built-in template seeding', () => {
  it('seeds all five built-ins into an empty Templates folder', () => {
    expect(missingBuiltInTemplates([]).map((template) => template.name)).toEqual([
      'Daily',
      'Meeting',
      'Project',
      'Reading',
      'Lecture',
    ]);
  });

  it('skips built-ins already present and ignores notes outside Templates', () => {
    expect(
      missingBuiltInTemplates([
        'Templates/Daily.md',
        'Templates/meeting.html',
        'Work/Daily.md',
        'Templates/My notes.md',
      ]).map((template) => template.name),
    ).toEqual(['Project', 'Reading', 'Lecture']);
  });

  it('seeds nothing once every built-in is present', () => {
    expect(
      missingBuiltInTemplates([
        'Templates/Daily.md',
        'Templates/Meeting.md',
        'Templates/Project.md',
        'Templates/Reading.md',
        'Templates/Lecture.md',
      ]),
    ).toEqual([]);
  });

  it('matches template names case-insensitively with either extension', () => {
    expect(templateNameExists(['Templates/Daily.md'], 'daily')).toBe(true);
    expect(templateNameExists(['Templates/Daily.md'], 'Daily')).toBe(true);
    expect(templateNameExists(['Templates/Meeting.html'], 'Meeting')).toBe(true);
    expect(templateNameExists(['Templates/Meeting.html'], 'Lecture')).toBe(false);
    expect(templateNameExists(['Work/Daily.md'], 'Daily')).toBe(false);
    expect(templateNameExists([], 'Daily')).toBe(false);
  });
});

describe('template list for the Templates view', () => {
  it('includes built-ins and nested templates flat, sorted by folder then name, with folder path in the label', async () => {
    const { listTemplateEntries, templateButtonLabel } = await import('../shared/templates');
    const entries = [
      { path: 'Templates/Work/Report.md', name: 'Report.md', kind: 'note' },
      { path: 'Templates/Meeting.md', name: 'Meeting.md', kind: 'note' },
      { path: 'Templates/Daily.md', name: 'Daily.md', kind: 'note' },
      { path: 'Templates/Work', name: 'Work', kind: 'notebook' },
      { path: 'Templates/Grid.grid.md', name: 'Grid.grid.md', kind: 'note' },
      { path: 'Research/Plan.md', name: 'Plan.md', kind: 'note' },
    ];
    const listed = listTemplateEntries(entries, (path) => path.endsWith('.grid.md'));
    expect(listed.map((entry) => entry.path)).toEqual([
      'Templates/Daily.md',
      'Templates/Meeting.md',
      'Templates/Work/Report.md',
    ]);
    expect(templateButtonLabel(listed[0])).toBe('Daily — Template');
    expect(templateButtonLabel(listed[2])).toBe('Report — Template — Templates/Work');
  });
});
