// @vitest-environment node
// SCRATCH repro for the 1.9.35-retest tags issue (Area C). Deleted once
// the real regression tests land in the proper files.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVaultService } from '../../electron/vault/service';

const directories: string[] = [];
const services: ReturnType<typeof createVaultService>[] = [];

async function folder() {
  const directory = await mkdtemp(path.join(process.cwd(), '.tags-repro-'));
  directories.push(directory);
  return directory;
}

async function open(root: string) {
  const service = createVaultService(root);
  services.push(service);
  await service.initialize();
  return service;
}

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.dispose()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('repro: remove-all tags on a captured web page', () => {
  it('sidecar tag removal is reflected in getTags in-session and after relaunch', async () => {
    const root = await folder();
    await mkdir(path.join(root, 'Seeded'), { recursive: true });
    await mkdir(path.join(root, '.a11ynotebook'), { recursive: true });
    await writeFile(
      path.join(root, 'Seeded', 'Page.webpage.html'),
      '<h1>Captured page</h1><p>Some #authorTag text.</p>',
    );
    await writeFile(
      path.join(root, '.a11ynotebook', 'file-metadata.json'),
      JSON.stringify({ 'Seeded/Page.webpage.html': { tags: ['research', 'captured'], fields: {} } }),
    );
    const service = await open(root);
    expect(await service.getTags()).toEqual(['authortag', 'captured', 'research']);

    // The metadata dialog's remove-all: an empty record deletes the
    // sidecar entry, exactly like the vaultSaveFileMetadata handler.
    await writeFile(path.join(root, '.a11ynotebook', 'file-metadata.json'), JSON.stringify({}));
    await service.refreshSearchIndex();
    const afterRemove = await service.getTags();
    console.log('getTags after sidecar remove-all (in-session):', afterRemove);
    expect(afterRemove).not.toContain('research');
    expect(afterRemove).not.toContain('captured');
    expect(afterRemove).toContain('authortag');

    // Relaunch: the removal must survive the reload, not come back
    // from the persisted search cache.
    await service.dispose();
    services.splice(services.indexOf(service), 1);
    const relaunched = await open(root);
    const afterRelaunch = await relaunched.getTags();
    console.log('getTags after relaunch:', afterRelaunch);
    expect(afterRelaunch).not.toContain('research');
    expect(afterRelaunch).not.toContain('captured');
  });
});
