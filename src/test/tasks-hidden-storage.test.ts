// @vitest-environment node
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVaultService } from '../../electron/vault/service';

// 1.9.31 (Area B): dialog-created tasks must not create a visible Tasks
// notebook. They live in hidden storage (`.tasks/` at the library root),
// which the vault scan and the search index both skip, and are listed
// only through getTasks. A top-level Tasks notebook left by 1.9.30 is
// migrated on open: its dialog-created task notes move into hidden
// storage, and the folder is removed when nothing else remains in it.
describe('hidden task storage', () => {
  let root: string;
  let service: ReturnType<typeof createVaultService>;

  beforeEach(async () => {
    root = path.join(process.cwd(), `.vault-tasks-hidden-${randomUUID()}`);
    await mkdir(root);
  });

  afterEach(async () => {
    await service?.dispose().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  async function open() {
    service = createVaultService(root);
    await service.initialize();
    return service;
  }

  it('stores a task with no notebook in hidden storage, not in a Tasks notebook', async () => {
    await open();
    const created = await service.createTask({ text: 'Buy milk' });
    expect(created).toEqual([expect.objectContaining({ text: 'Buy milk', complete: false })]);
    expect(created[0].path).toBe('.tasks/Buy milk.md');
    const vault = await service.getVault();
    expect(vault.entries.find((entry) => entry.path === 'Tasks')).toBeUndefined();
    expect(vault.entries.find((entry) => entry.path === '.tasks')).toBeUndefined();
    await expect(lstat(path.join(root, '.tasks', 'Buy milk.md'))).resolves.toMatchObject({ isFile: expect.any(Function) });
    // Hidden task notes are not search results: the search index skips
    // dot-prefixed entries, so task text is found through the Tasks view.
    expect(await service.search({ text: 'milk' })).toHaveLength(0);
  });

  it('still stores a task in an explicitly chosen notebook', async () => {
    await open();
    await service.createFolder('Work');
    const created = await service.createTask({ notebookPath: 'Work', text: 'Plan review' });
    expect(created[0].path).toBe('Work/Plan review.md');
    const vault = await service.getVault();
    expect(
      vault.entries
        .find((entry) => entry.path === 'Work')
        ?.children?.some((entry) => entry.path === 'Work/Plan review.md'),
    ).toBe(true);
  });

  it('lists hidden tasks alongside in-note tasks and toggles them', async () => {
    await open();
    await service.createFolder('Research');
    await service.createNote('Research/Checklist.md', '# Checklist\n\n- [ ] Buy milk\n');
    const created = await service.createTask({ text: 'Call the clinic' });
    const hidden = created.find((task) => task.text === 'Call the clinic');
    expect(hidden?.path).toBe('.tasks/Call the clinic.md');
    const all = await service.getTasks();
    expect(all.map((task) => task.text).sort()).toEqual(['Buy milk', 'Call the clinic']);
    const updated = await service.toggleTask(hidden!.path, hidden!.line!, true);
    expect(updated.find((task) => task.text === 'Call the clinic')?.complete).toBe(true);
  });

  it('exposes hidden task notes for reminder collection', async () => {
    await open();
    await service.createTask({ text: 'Remind me', reminder: '2026-12-01 09:00' });
    const notes = await service.getTaskStorageNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].path).toBe('.tasks/Remind me.md');
    expect(notes[0].content).toContain('remind:2026-12-01 09:00');
  });

  it('migrates dialog-created task notes out of a 1.9.30 Tasks notebook on open', async () => {
    const stableId = '01234567-89ab-cdef-0123-456789abcdef';
    await mkdir(path.join(root, 'Tasks'));
    await mkdir(path.join(root, 'Research'));
    await writeFile(
      path.join(root, 'Tasks', 'Review the guide.md'),
      `- [ ] Review the guide priority:normal <!-- a11y-task-id:${stableId} -->\n`,
    );
    await writeFile(path.join(root, 'Tasks', 'Keep me.md'), '# Keep me\n');
    await writeFile(path.join(root, 'Research', 'Guide.md'), '# Guide\n');
    await mkdir(path.join(root, '.a11ynotebook'));
    await writeFile(
      path.join(root, '.a11ynotebook', 'task-links.json'),
      JSON.stringify({
        version: 1,
        links: [
          {
            id: 'link-1',
            taskId: `Tasks/Review the guide.md#${stableId}`,
            taskPath: 'Tasks/Review the guide.md',
            kind: 'note',
            target: 'Research/Guide.md',
          },
        ],
      }),
    );
    await open();
    expect(await readFile(path.join(root, '.tasks', 'Review the guide.md'), 'utf8')).toContain('Review the guide');
    await expect(lstat(path.join(root, 'Tasks', 'Review the guide.md'))).rejects.toThrow();
    // The user's own note stays, so the folder stays with it.
    expect(await readFile(path.join(root, 'Tasks', 'Keep me.md'), 'utf8')).toBe('# Keep me\n');
    const tasks = await service.getTasks();
    expect(tasks.find((task) => task.text === 'Review the guide')?.path).toBe('.tasks/Review the guide.md');
    const links = await service.getTaskLinks();
    expect(links).toHaveLength(1);
    expect(links[0].taskPath).toBe('.tasks/Review the guide.md');
    expect(links[0].taskId).toBe(`.tasks/Review the guide.md#${stableId}`);
    expect(links[0].target).toBe('Research/Guide.md');
    // A second open moves nothing again: exactly one copy exists.
    await service.dispose();
    await open();
    expect((await service.getTasks()).filter((task) => task.text === 'Review the guide')).toHaveLength(1);
    await expect(lstat(path.join(root, '.tasks', 'Review the guide.md'))).resolves.toBeDefined();
  });

  it('removes the Tasks folder when it held only dialog-created task notes', async () => {
    const stableId = '12345678-89ab-cdef-0123-456789abcdef';
    await mkdir(path.join(root, 'Tasks'));
    await writeFile(
      path.join(root, 'Tasks', 'Only task.md'),
      `- [ ] Only task priority:normal <!-- a11y-task-id:${stableId} -->\n`,
    );
    await open();
    await expect(lstat(path.join(root, 'Tasks'))).rejects.toThrow();
    expect((await service.getTasks()).map((task) => task.text)).toEqual(['Only task']);
    expect((await service.getTasks())[0].path).toBe('.tasks/Only task.md');
  });

  it('leaves a hand-written multi-line note in Tasks alone during migration', async () => {
    await mkdir(path.join(root, 'Tasks'));
    await writeFile(
      path.join(root, 'Tasks', 'My list.md'),
      '# My list\n\n- [ ] First thing\n- [ ] Second thing\n',
    );
    await open();
    expect(await readFile(path.join(root, 'Tasks', 'My list.md'), 'utf8')).toContain('First thing');
    await expect(lstat(path.join(root, '.tasks'))).rejects.toThrow();
    expect((await service.getTasks()).map((task) => task.text).sort()).toEqual(['First thing', 'Second thing']);
  });
});
