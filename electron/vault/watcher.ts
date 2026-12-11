import { watch, type FSWatcher } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { checkedVaultPath, isVisibleVaultPath } from './search';
import type { VaultChangedEvent } from '../../src/shared/search';

export interface VaultWatcherOptions {
  debounceMs?: number;
  /** Useful for environments where recursive fs.watch is unavailable. */
  recursive?: boolean;
  onError?: (error: unknown) => void;
}

export async function createVaultWatcher(
  root: string,
  onChanged: (event: VaultChangedEvent) => void | Promise<void>,
  options: VaultWatcherOptions = {},
) {
  const watchers = new Map<string, FSWatcher>();
  /**
   * Pending paths with the epoch milliseconds when each path's own most
   * recent change was observed. Per-path times matter: one timestamp
   * for the whole debounced batch let an unrelated later change
   * re-stamp every path in the batch, so a just-imported document
   * opened quickly was reported as changed after it opened when only
   * some other file had changed since.
   */
  const pending = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let recursive = options.recursive ?? (process.platform === 'win32' || process.platform === 'darwin');
  let running: Promise<void> = Promise.resolve();

  function report(error: unknown) {
    try {
      options.onError?.(error);
    } catch {
      /* An error reporter must not cause an unhandled rejection. */
    }
  }

  // The calendar and task-link stores are private metadata, but the
  // Calendar and Tasks screens display them, so their changes must reach
  // the screens like any visible file. Every other private file stays
  // invisible to the watcher.
  const REPORTED_STORE_PATHS = new Set(['.a11ynotebook/calendar.json', '.a11ynotebook/task-links.json']);

  function schedule(relative: string) {
    if (closed || (relative && !REPORTED_STORE_PATHS.has(relative) && !isVisibleVaultPath(relative))) return;
    pending.set(relative, Date.now());
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      running = running
        .then(async () => {
          if (closed || !pending.size) return;
          // Seal the batch's paths with their own timestamps: a change
          // that arrives during the reconcile below belongs to the
          // next batch, not this one — including a fresh change to a
          // path already in this batch, whose newer time must not be
          // folded into the sealed batch or lost.
          const changedAtByPath: Record<string, number> = Object.fromEntries(pending);
          const paths = Object.keys(changedAtByPath).sort();
          pending.clear();
          const changedAt = Math.max(...Object.values(changedAtByPath));
          if (!recursive) await reconcile();
          if (!closed) await onChanged({ vaultPath: root, paths, changedAt, changedAtByPath });
        })
        .catch(report);
    }, options.debounceMs ?? 100);
  }

  function attach(relative: string, recursiveWatch = false) {
    if (closed) return;
    const absolute = relative ? path.join(root, relative) : root;
    const watcher = watch(absolute, { recursive: recursiveWatch }, (_event, filename) => {
      const name = filename?.toString().replace(/\\/g, '/');
      schedule(name ? (relative ? `${relative}/${name}` : name) : relative);
    });
    watcher.on('error', (error) => {
      watcher.close();
      watchers.delete(relative);
      report(error);
      schedule(relative);
    });
    watchers.set(relative, watcher);
  }

  async function reconcile() {
    const directories = new Set<string>();
    async function walk(relative: string) {
      if (closed) return;
      try {
        const absolute = relative ? await checkedVaultPath(root, relative) : root;
        if (closed) return;
        directories.add(relative);
        if (!watchers.has(relative)) attach(relative);
        for (const entry of await readdir(absolute, { withFileTypes: true })) {
          if (
            entry.isDirectory() &&
            !entry.isSymbolicLink() &&
            (!entry.name.startsWith('.') || entry.name === '.a11ynotebook')
          ) {
            await walk(relative ? `${relative}/${entry.name}` : entry.name);
          }
        }
      } catch (error) {
        if (
          !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '') &&
          !(error instanceof Error && error.message.includes('Symbolic links'))
        )
          report(error);
      }
    }
    await walk('');
    for (const [relative, watcher] of watchers) {
      if (!directories.has(relative)) {
        watcher.close();
        watchers.delete(relative);
      }
    }
  }

  if (recursive) {
    try {
      attach('', true);
    } catch {
      recursive = false;
    }
  }
  if (!recursive) await reconcile();
  if (!watchers.has('')) throw new Error('Unable to watch the library folder.');

  return {
    async dispose() {
      closed = true;
      if (timer) clearTimeout(timer);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
      pending.clear();
      await running;
    },
  };
}
