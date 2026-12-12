/**
 * The cell keyboard focus should land on when a grid view is entered:
 * the cell for the already-selected item when there is one, else the
 * grid's active cell (tabIndex 0), else the first cell, else the
 * panel itself. Mirrors the focus-restore logic used after closing a
 * note or a library.
 *
 * The selected item wins over the active cell because a grid that has
 * just mounted marks its first row active: landing there would select
 * that row on focus, silently changing the context the user arrived
 * with — Ctrl+2 would switch the selected notebook to the first one,
 * and the next Ctrl+3 would open that notebook instead of theirs.
 * Landing on the selected row selects what is already selected.
 */
export function findGridFocusTarget(
  panel: HTMLElement | null,
  preferredPath?: string | null,
): HTMLElement | null {
  if (!panel) return null;
  const cells = Array.from(panel.querySelectorAll<HTMLElement>('[role="grid"] [role="gridcell"]'));
  if (preferredPath) {
    const preferred = cells.find(
      (cell) => cell.dataset.path === preferredPath && cell.getAttribute('aria-colindex') === '1',
    );
    if (preferred) return preferred;
  }
  return cells.find((cell) => cell.tabIndex === 0) ?? cells[0] ?? panel;
}

/**
 * The element keyboard focus should land on when a Ctrl+1/2/3/4 view
 * opens: inside its grid, per the Dec 11, 2026 decision ("Land in
 * the grid, announce the view"). Libraries, Notebooks, and Notes and
 * Files are DetailsView grids; Tasks is a table, so its first task
 * row is the landing spot, with the view heading as the fallback when
 * no tasks are showing. The heading mounts with the view, so focusing
 * it never announces the previous view's name the way the persistent
 * tab panel can.
 */
export function findViewGridFocusTarget(
  panel: HTMLElement | null,
  tab: string,
  preferredPath?: string | null,
): HTMLElement | null {
  if (!panel) return null;
  if (tab === 'tasks') {
    return (
      panel.querySelector<HTMLElement>('[data-context="task-row"]') ??
      panel.querySelector<HTMLElement>('#tasks-heading') ??
      panel
    );
  }
  return findGridFocusTarget(panel, preferredPath);
}
