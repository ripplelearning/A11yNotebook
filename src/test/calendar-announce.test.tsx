import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultInfo, VaultTask } from '../shared/types';
import type { CalendarAppointment } from '../shared/calendar';
import { DEFAULT_SETTINGS, type NotebookSettings } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const appointments: CalendarAppointment[] = [
  {
    id: 'a1',
    title: 'Team review meeting',
    start: '2026-11-10T14:00:00-08:00',
    allDay: false,
    location: 'Room 4',
    description: 'Quarterly accessibility review',
  },
];

function setup(
  options: {
    tasks?: VaultTask[];
    autoFocusGrids?: boolean;
    getTasks?: () => Promise<VaultTask[]>;
  } = {},
) {
  const vault: VaultInfo = {
    path: '/study',
    name: 'Study',
    entries: [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [{ name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' }],
      },
    ],
  };
  let menuListener: ((command: MenuCommand) => void) | undefined;
  const bridge = {
    updater: {
      check: vi.fn(),
      download: vi.fn(),
      installNow: vi.fn(),
      onStatus: vi.fn(() => () => {}),
    },
    onMenuCommand: (callback: (command: MenuCommand) => void) => {
      menuListener = callback;
      return () => {
        menuListener = undefined;
      };
    },
    vault: {
      ...vaultExtensions(),
      get: vi.fn(async () => vault),
      open: vi.fn(async () => vault),
      createLibrary: vi.fn(async () => ({ name: 'New library', path: '/new', entries: [] })),
      getSettings: vi.fn(
        async () =>
          ({
            ...DEFAULT_SETTINGS,
            showCommandButtons: true,
            autoFocusGridsOnViewSwitch: options.autoFocusGrids ?? false,
          }) as NotebookSettings,
      ),
      getTasks: vi.fn(options.getTasks ?? (async () => options.tasks ?? ([] as VaultTask[]))),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      getReminders: vi.fn(async () => []),
      getCalendar: vi.fn(async () => appointments),
      saveCalendar: vi.fn(async () => undefined),
      search: vi.fn(async () => []),
      isNoteEncrypted: vi.fn(async () => false),
      onSecurityLocked: vi.fn(() => () => {}),
      readNote: vi.fn(async () => '# Plan\n'),
      saveNote: vi.fn(async () => {}),
      createNote: vi.fn(async () => vault),
      createNotebook: vi.fn(async () => vault),
      openWith: vi.fn(async () => ({ cancelled: false })),
      importEntry: vi.fn(),
      adoptEncrypted: vi.fn(),
    },
  };
  window.a11yNotebook = bridge as unknown as NotebookBridge;
  window.localStorage.setItem(
    'a11y-notebook.tutorial',
    JSON.stringify({ suppressed: true, lastVersionSeen: '' }),
  );
  render(<App />);
  return { menu: (command: MenuCommand) => act(() => menuListener?.(command)) };
}

function shortcut(key: string, extra = {}) {
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...extra });
}

function statusText() {
  return within(screen.getByLabelText('Status bar')).getByRole('status').textContent;
}

describe('calendar view announcements', () => {
  it('Ctrl+5 from the Notes and Files grid announces Calendar and lands focus on the Calendar heading', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    // Navigate by shortcut so the status bar holds the notes-files label,
    // exactly as in Tristen's real flow before she presses Ctrl+5: her
    // 1.9.34 retest heard that label instead of the Calendar.
    shortcut('2');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Notebooks in Study' });
    fireEvent.keyDown(await screen.findByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Research',
    });
    await waitFor(() => expect(statusText()).toBe('Notes and Files in Research'), { timeout: 10000 });
    const cell = within(screen.getByRole('tabpanel')).getByRole('gridcell', { name: 'Plan.md' });
    cell.focus();
    expect(cell).toHaveFocus();

    shortcut('5');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    await waitFor(() => expect(statusText()).toBe('Calendar'), { timeout: 10000 });
    // Focus lands on the Calendar view's own heading, which mounts with
    // the view: its name is the Calendar's, never the previous view's.
    // It must NOT land on the tab panel — the panel is one persistent
    // element whose aria-label changes in the same commit as the focus
    // move, and the screen reader announced its pre-change name
    // ("Notes and Files in Research") instead of the Calendar.
    const heading = within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Calendar in Study' });
    expect(document.activeElement).toBe(heading);
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
  });

  it('the menu Calendar command announces Calendar too', async () => {
    const { menu } = setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('3');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Study',
    });
    menu('show-calendar');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    await waitFor(() => expect(statusText()).toBe('Calendar'), { timeout: 10000 });
    expect(document.activeElement).toBe(
      within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Calendar in Study' }),
    );
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
  });

  it('pressing Ctrl+5 again with focus already on the Calendar heading announces Calendar again', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('5');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    await waitFor(() => expect(statusText()).toBe('Calendar'), { timeout: 10000 });
    const heading = within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Calendar in Study' });
    expect(document.activeElement).toBe(heading);

    shortcut('5');
    // The re-announce clears the region first, then sets it again.
    expect(statusText()).toBe('');
    await waitFor(() => expect(statusText()).toBe('Calendar'), { timeout: 10000 });
    expect(document.activeElement).toBe(heading);
  });

  it('Ctrl+6 announces Reminders and Ctrl+7 announces Cognitive Tools', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('6');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Reminders in Study' });
    await waitFor(() => expect(statusText()).toBe('Reminders'), { timeout: 10000 });
    // Focus lands on the Reminders view's own heading, not the tab
    // panel: the panel is one persistent element whose aria-label
    // changes in the same commit as the focus move, and the screen
    // reader announced its pre-change name instead of the new view.
    const remindersHeading = within(screen.getByRole('tabpanel')).getByRole('heading', {
      name: 'Reminders in Study',
    });
    expect(document.activeElement).toBe(remindersHeading);
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
    shortcut('7');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Cognitive Tools in Study' });
    await waitFor(() => expect(statusText()).toBe('Cognitive Tools'), { timeout: 10000 });
    const assetsHeading = within(screen.getByRole('tabpanel')).getByRole('heading', {
      name: 'Cognitive Tools in Study',
    });
    expect(document.activeElement).toBe(assetsHeading);
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
    shortcut('0');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Contents in Study' });
    await waitFor(() => expect(statusText()).toBe('Contents'), { timeout: 10000 });
    const contentsHeading = within(screen.getByRole('tabpanel')).getByRole('heading', {
      name: 'Contents in Study',
    });
    expect(document.activeElement).toBe(contentsHeading);
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
  });

  it('Ctrl+5, Ctrl+6, Ctrl+7, Ctrl+0 in sequence announce and focus each view in turn', async () => {
    // The regression test for Tristen's 1.9.36 retest: Ctrl+5 announced
    // the Calendar, but Ctrl+6/7/0 announced nothing about the new
    // view — navigateScreen announced in the same tick as the tab
    // change while focus never left the tab panel. Each step must
    // land focus on that view's own heading and announce its name.
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    const steps: { key: string; heading: string; status: string }[] = [
      { key: '5', heading: 'Calendar in Study', status: 'Calendar' },
      { key: '6', heading: 'Reminders in Study', status: 'Reminders' },
      { key: '7', heading: 'Cognitive Tools in Study', status: 'Cognitive Tools' },
      { key: '0', heading: 'Contents in Study', status: 'Contents' },
    ];
    for (const step of steps) {
      shortcut(step.key);
      await within(screen.getByRole('tabpanel')).findByRole('heading', { name: step.heading });
      await waitFor(() => expect(statusText()).toBe(step.status), { timeout: 10000 });
      expect(document.activeElement).toBe(
        within(screen.getByRole('tabpanel')).getByRole('heading', { name: step.heading }),
      );
      expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
    }
  });

  it('the menu Contents command announces Contents and lands focus on the Contents heading', async () => {
    // The menu route reaches Contents through the command registry
    // (showContents), not the show-* handler in App.tsx: it must
    // take the same heading-focus path.
    const { menu } = setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    menu('show-contents');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Contents in Study' });
    await waitFor(() => expect(statusText()).toBe('Contents'), { timeout: 10000 });
    expect(document.activeElement).toBe(
      within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Contents in Study' }),
    );
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
  });

  it('pressing Ctrl+6 again with focus already on the Reminders heading announces Reminders again', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('6');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Reminders in Study' });
    await waitFor(() => expect(statusText()).toBe('Reminders'), { timeout: 10000 });
    const heading = within(screen.getByRole('tabpanel')).getByRole('heading', {
      name: 'Reminders in Study',
    });
    expect(document.activeElement).toBe(heading);

    shortcut('6');
    // The re-announce clears the region first, then sets it again.
    expect(statusText()).toBe('');
    await waitFor(() => expect(statusText()).toBe('Reminders'), { timeout: 10000 });
    expect(document.activeElement).toBe(heading);
  });

  it('opening an appointment from search results opens the Calendar view', async () => {
    // The appointment is found through the calendar, not the file index:
    // the search mock returns no file matches, and the app's local
    // appointment search surfaces it from getCalendar.
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    const searchButton = screen.getByRole('button', { name: 'Search' });
    searchButton.focus();
    fireEvent.click(searchButton);
    const dialog = await screen.findByRole('dialog', { name: 'Search' }, { timeout: 10000 });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Global search' }), {
      target: { value: 'review' },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Appointment: Team review meeting' }, { timeout: 10000 }),
    );
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    // The appointment itself opens for editing once it loads.
    await screen.findByRole('dialog', { name: 'Edit appointment' }, { timeout: 10000 });
  });

  it('Ctrl+1, Ctrl+2, Ctrl+3, Ctrl+4 land in the grid and announce the view with its context', async () => {
    // Dec 11, 2026 decisions: align Ctrl+1/2/3/4 with the other view
    // shortcuts, land in the grid, and include the notebook name.
    // Focus must be inside the grid/table — not on the tab panel,
    // whose pre-change aria-label is what a screen reader announced
    // instead of the new view in the Calendar bug — and the status
    // announcement must name the landed view with its context.
    setup({
      tasks: [
        { id: 't1', path: 'Research/Plan.md', text: 'Write plan', complete: false },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    const panel = () => screen.getByRole('tabpanel');

    shortcut('1');
    await within(panel()).findByRole('heading', { name: 'Study' });
    await waitFor(() => expect(statusText()).toBe('Libraries in Study'), { timeout: 10000 });
    expect(document.activeElement).toBe(
      within(panel()).getByRole('gridcell', { name: 'Study' }),
    );
    expect(document.activeElement).not.toBe(panel());

    shortcut('2');
    await within(panel()).findByRole('heading', { name: 'Notebooks in Study' });
    await waitFor(() => expect(statusText()).toBe('Notebooks in Study'), { timeout: 10000 });
    expect(document.activeElement).toBe(
      within(panel()).getByRole('gridcell', { name: 'Research' }),
    );

    // Open the notebook so Notes and Files has a notebook context,
    // then leave and come back with Ctrl+3.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    await within(panel()).findByRole('heading', { name: 'Notes and Files in Research' });
    shortcut('5');
    await within(panel()).findByRole('heading', { name: 'Calendar in Study' });
    await waitFor(() => expect(statusText()).toBe('Calendar'), { timeout: 10000 });

    shortcut('3');
    await within(panel()).findByRole('heading', { name: 'Notes and Files in Research' });
    await waitFor(() => expect(statusText()).toBe('Notes and Files in Research'), {
      timeout: 10000,
    });
    expect(document.activeElement).toBe(
      within(panel()).getByRole('gridcell', { name: 'Plan.md' }),
    );
    expect(document.activeElement).not.toBe(panel());

    shortcut('4');
    await within(panel()).findByRole('heading', { name: 'Tasks in Study' });
    await waitFor(() => expect(statusText()).toBe('Tasks in Study'), { timeout: 10000 });
    const row = document.activeElement as HTMLElement;
    expect(row.dataset.context).toBe('task-row');
    expect(row.textContent).toContain('Write plan');
  });

  it('pressing Ctrl+3 again with focus already in the grid announces again and keeps focus', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('2');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notebooks in Study',
    });
    await waitFor(() => expect(statusText()).toBe('Notebooks in Study'), { timeout: 10000 });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Research',
    });
    shortcut('3');
    await waitFor(() => expect(statusText()).toBe('Notes and Files in Research'), {
      timeout: 10000,
    });
    const cell = within(screen.getByRole('tabpanel')).getByRole('gridcell', { name: 'Plan.md' });
    expect(document.activeElement).toBe(cell);

    shortcut('3');
    expect(statusText()).toBe('');
    await waitFor(() => expect(statusText()).toBe('Notes and Files in Research'), {
      timeout: 10000,
    });
    expect(document.activeElement).toBe(cell);
  });

  it('Ctrl+4 with no tasks lands on the Tasks heading and announces Tasks in Study', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('4');
    const heading = await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Tasks in Study',
    });
    await waitFor(() => expect(statusText()).toBe('Tasks in Study'), { timeout: 10000 });
    expect(document.activeElement).toBe(heading);
    expect(document.activeElement).not.toBe(screen.getByRole('tabpanel'));
  });

  it('Ctrl+4 before the tasks load lands on the heading, then completes onto the first row when they arrive', async () => {
    // Windows CI, PR #345: Ctrl+4 pressed while the task scan (or the
    // template seeding that creates the first tasks) was still in
    // flight landed on the Tasks heading, and focus stayed there
    // after the rows rendered — the grid landing never completed.
    let resolveTasks: (tasks: VaultTask[]) => void = () => {};
    const tasksPromise = new Promise<VaultTask[]>((resolve) => {
      resolveTasks = resolve;
    });
    setup({ getTasks: () => tasksPromise });
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('4');
    const heading = await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Tasks in Study',
    });
    await waitFor(() => expect(statusText()).toBe('Tasks in Study'), { timeout: 10000 });
    expect(document.activeElement).toBe(heading);

    await act(async () => {
      resolveTasks([{ id: 't1', path: 'Research/Plan.md', text: 'Write plan', complete: false }]);
    });
    await waitFor(
      () => {
        const row = document.activeElement as HTMLElement;
        expect(row.dataset.context).toBe('task-row');
        expect(row.textContent).toContain('Write plan');
      },
      { timeout: 10000 },
    );
  });

  it('tasks arriving after focus moved off the Tasks heading do not yank focus back', async () => {
    let resolveTasks: (tasks: VaultTask[]) => void = () => {};
    const tasksPromise = new Promise<VaultTask[]>((resolve) => {
      resolveTasks = resolve;
    });
    setup({ getTasks: () => tasksPromise });
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('4');
    const heading = await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Tasks in Study',
    });
    await waitFor(() => expect(statusText()).toBe('Tasks in Study'), { timeout: 10000 });
    expect(document.activeElement).toBe(heading);

    // The user moves on before the rows arrive: the late completion
    // must not steal focus from where they went.
    const searchButton = screen.getByRole('button', { name: 'Search' });
    searchButton.focus();
    await act(async () => {
      resolveTasks([{ id: 't1', path: 'Research/Plan.md', text: 'Write plan', complete: false }]);
    });
    await within(screen.getByRole('tabpanel')).findByText(/Write plan/);
    expect(document.activeElement).toBe(searchButton);
  });

  it('auto-focus grids on does not fight the Ctrl+2 landing or its announcement', async () => {
    setup({ autoFocusGrids: true });
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('5');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    await waitFor(() => expect(statusText()).toBe('Calendar'), { timeout: 10000 });
    shortcut('2');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notebooks in Study',
    });
    await waitFor(() => expect(statusText()).toBe('Notebooks in Study'), { timeout: 10000 });
    expect(document.activeElement).toBe(
      within(screen.getByRole('tabpanel')).getByRole('gridcell', { name: 'Research' }),
    );
  });
});
