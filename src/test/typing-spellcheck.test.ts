import { describe, expect, it } from 'vitest';
import { findTypingIssues } from '../shared/spelling';

describe('findTypingIssues', () => {
  it('flags misspellings without suggestions', async () => {
    const issues = await findTypingIssues('This is teh way.');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      type: 'spelling',
      text: 'teh',
      start: 8,
      end: 11,
      suggestions: [],
    });
  });

  it('flags grammar issues, including a lowercase pronoun i', async () => {
    const issues = await findTypingIssues('i went to the the store.');
    const grammar = issues.filter((issue) => issue.type === 'grammar');
    expect(grammar.map((issue) => issue.rule)).toContain('capital-i');
    expect(grammar.map((issue) => issue.rule)).toContain('repeated-word');
  });

  it('skips custom words, acronyms, and masked code', async () => {
    const issues = await findTypingIssues('The NASA report mentions zqxwv and `teh code`.', ['zqxwv'], true);
    expect(issues).toHaveLength(0);
  });

  it('returns issues in document order', async () => {
    const issues = await findTypingIssues('teh first and teh second.');
    expect(issues.map((issue) => issue.text)).toEqual(['teh', 'teh']);
  });
});
