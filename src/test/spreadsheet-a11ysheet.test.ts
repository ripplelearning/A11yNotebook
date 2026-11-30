// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { convertImportedBytes, readImportSource } from '../../electron/vault/import';
import { createVaultService } from '../../electron/vault/service';
import { parseXlsxWorkbook } from '../../electron/vault/xlsx-parser';
import { writeXlsxWorkbookFresh } from '../../electron/vault/xlsx-writer';
import { blankSpreadsheetWorkbook } from '../../src/shared/spreadsheet';
import type { VaultEntry } from '../../src/shared/types';

const services: ReturnType<typeof createVaultService>[] = [];
let root = '';

beforeEach(async () => {
  root = path.resolve(`.test-a11ysheet-${randomUUID()}`);
  await mkdir(root);
  const service = createVaultService(root);
  services.push(service);
  await service.initialize();
  await service.createFolder('Research');
});

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.dispose()));
  await rm(root, { recursive: true, force: true });
});

function service() {
  return services[0];
}

function flatten(entries: readonly VaultEntry[]): VaultEntry[] {
  return entries.flatMap((entry) => [entry, ...flatten(entry.children ?? [])]);
}

describe('spreadsheet notes use the generic .a11ysheet extension', () => {
  it('creates a new spreadsheet as .a11ysheet holding xlsx bytes', async () => {
    const view = await service().createSpreadsheet('Research/Budget.a11ysheet');
    const entry = flatten(view.entries).find((item) => item.name === 'Budget.a11ysheet');
    expect(entry).toBeDefined();
    expect(entry?.path).toBe('Research/Budget.a11ysheet');
    const parsed = parseXlsxWorkbook(await readFile(path.join(root, 'Research', 'Budget.a11ysheet')));
    expect(parsed.sourceFormat).toBe('xlsx');
    expect(parsed.sheets).toHaveLength(1);
    expect(parsed.sheets[0].name).toBe('Sheet1');
    expect(parsed.sheets[0].rows).toEqual([]);
  });

  it('refuses .xlsx for a new spreadsheet note', async () => {
    await expect(service().createSpreadsheet('Research/Budget.xlsx')).rejects.toThrow(/\.a11ysheet/);
  });

  it('reads and saves a .a11ysheet spreadsheet', async () => {
    await service().createSpreadsheet('Research/Budget.a11ysheet');
    const loaded = await service().readSpreadsheet('Research/Budget.a11ysheet');
    expect(loaded.sourceFormat).toBe('xlsx');
    expect(loaded.sheets[0].rows).toEqual([]);
    loaded.sheets[0].rows = [[{ text: '42', value: 42 }]];
    await service().saveSpreadsheet('Research/Budget.a11ysheet', loaded);
    const reread = await service().readSpreadsheet('Research/Budget.a11ysheet');
    expect(reread.sheets[0].rows[0][0].text).toBe('42');
  });

  it('still reads and saves an existing .xlsx spreadsheet', async () => {
    await writeFile(path.join(root, 'Research', 'Legacy.xlsx'), writeXlsxWorkbookFresh(blankSpreadsheetWorkbook()));
    const loaded = await service().readSpreadsheet('Research/Legacy.xlsx');
    expect(loaded.sourceFormat).toBe('xlsx');
    loaded.sheets[0].rows = [[{ text: 'Kept' }]];
    await service().saveSpreadsheet('Research/Legacy.xlsx', loaded);
    expect((await service().readSpreadsheet('Research/Legacy.xlsx')).sheets[0].rows[0][0].text).toBe('Kept');
  });

  it('lists a creation time for scanned entries', async () => {
    await service().createSpreadsheet('Research/Budget.a11ysheet');
    const view = await service().getVault();
    const entry = flatten(view.entries).find((item) => item.path === 'Research/Budget.a11ysheet');
    expect(entry).toBeDefined();
    expect(typeof entry?.createdMs).toBe('number');
    expect(entry?.createdMs).toBeGreaterThan(0);
  });

  it('imports a .a11ysheet file as xlsx bytes', async () => {
    const source = path.join(root, 'Budget.a11ysheet');
    await writeFile(source, writeXlsxWorkbookFresh(blankSpreadsheetWorkbook()));
    const bytes = await readImportSource(source);
    expect(parseXlsxWorkbook(bytes).sheets[0].name).toBe('Sheet1');
    expect(convertImportedBytes(source, bytes).extension).toBe('.a11ysheet');
  });
});
