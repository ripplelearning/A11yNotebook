import { describe, expect, it } from 'vitest';
import { findGridFocusTarget, findViewGridFocusTarget } from '../renderer/grid-focus';

function buildPanel(
  cells: Array<{ text: string; tabIndex: number; path?: string; colIndex?: number }>,
): HTMLElement {
  const panel = document.createElement('section');
  const grid = document.createElement('div');
  grid.setAttribute('role', 'grid');
  for (const cell of cells) {
    const element = document.createElement('div');
    element.setAttribute('role', 'gridcell');
    element.tabIndex = cell.tabIndex;
    element.textContent = cell.text;
    if (cell.path) element.dataset.path = cell.path;
    if (cell.colIndex) element.setAttribute('aria-colindex', String(cell.colIndex));
    grid.appendChild(element);
  }
  panel.appendChild(grid);
  return panel;
}

describe('findGridFocusTarget', () => {
  it('prefers the grid active cell over the first cell', () => {
    const panel = buildPanel([
      { text: 'First', tabIndex: -1 },
      { text: 'Active', tabIndex: 0 },
    ]);
    expect(findGridFocusTarget(panel)?.textContent).toBe('Active');
  });

  it('falls back to the first cell when no cell is active', () => {
    const panel = buildPanel([
      { text: 'First', tabIndex: -1 },
      { text: 'Second', tabIndex: -1 },
    ]);
    expect(findGridFocusTarget(panel)?.textContent).toBe('First');
  });

  it('falls back to the panel when there is no grid', () => {
    const panel = document.createElement('section');
    expect(findGridFocusTarget(panel)).toBe(panel);
  });

  it('returns null without a panel', () => {
    expect(findGridFocusTarget(null)).toBeNull();
  });
});

describe('findGridFocusTarget preferred row', () => {
  it('lands on the selected row instead of the freshly mounted active cell', () => {
    // A just-mounted grid marks its first row active; landing there
    // would select it on focus and change the selected notebook.
    const panel = buildPanel([
      { text: 'First', tabIndex: 0, path: 'First', colIndex: 1 },
      { text: 'Selected', tabIndex: -1, path: 'Selected', colIndex: 1 },
      { text: 'Notebook', tabIndex: -1, path: 'Selected', colIndex: 2 },
    ]);
    expect(findGridFocusTarget(panel, 'Selected')?.textContent).toBe('Selected');
  });

  it('falls back to the active cell when the selected row is not in the grid', () => {
    const panel = buildPanel([
      { text: 'First', tabIndex: 0, path: 'First', colIndex: 1 },
      { text: 'Second', tabIndex: -1, path: 'Second', colIndex: 1 },
    ]);
    expect(findGridFocusTarget(panel, 'Elsewhere/Note.md')?.textContent).toBe('First');
  });
});

describe('findViewGridFocusTarget', () => {
  it('lands on the first task row in the Tasks table', () => {
    const panel = document.createElement('section');
    panel.innerHTML =
      '<h2 id="tasks-heading" tabindex="-1">Tasks in Study</h2>' +
      '<table><tbody><tr data-context="task-row" tabindex="-1"><th>Write plan</th></tr></tbody></table>';
    expect(findViewGridFocusTarget(panel, 'tasks')?.textContent).toContain('Write plan');
  });

  it('falls back to the Tasks heading when no tasks are showing', () => {
    const panel = document.createElement('section');
    panel.innerHTML = '<h2 id="tasks-heading" tabindex="-1">Tasks in Study</h2><p>No tasks.</p>';
    expect(findViewGridFocusTarget(panel, 'tasks')?.id).toBe('tasks-heading');
  });
});
