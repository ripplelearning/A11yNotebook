import { rename } from 'node:fs/promises';

/**
 * Rename a staging file over its destination, retrying the transient
 * lock refusals Windows gives while another process (an indexer, an
 * antivirus scan, a sync client) briefly holds the destination open:
 * EPERM, EBUSY, or EACCES. The staging file is left intact by a
 * refused rename, so the same file is retried after a short pause;
 * three attempts span about 150 ms, long enough for a momentary hold
 * and short enough that a genuinely locked file still fails promptly.
 * Only lock errors are retried — anything else, including a changed
 * library reported by assertCurrent, fails at once, and a file that
 * stays locked still throws after the last attempt: the retry absorbs
 * a momentary refusal, it never masks a real failure.
 *
 * The sidecar metadata store learned this first; note saves replace
 * the note file the same way and intermittently failed on Windows
 * ("Could not save the note metadata") for the same reason, so every
 * atomic replace-over-existing path shares this helper.
 */
export async function renameWithLockRetry(
  temporary: string,
  destination: string,
  assertCurrent?: () => void,
): Promise<void> {
  const isLockError = (error: unknown) =>
    ['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '');
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      assertCurrent?.();
      await rename(temporary, destination);
      return;
    } catch (error) {
      lastError = error;
      if (!isLockError(error) || attempt === 2) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
  throw lastError;
}
