import { test, expect } from '@playwright/test';
import {
  chooseMicrophoneIfAsked,
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  pressShortcut,
  seedLibrary,
  statusLine,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Dictation model re-ask (1.9.28 retest): Tristen chose the smaller
 * model on November 26, the microphone was denied, and on November 28
 * dictation never asked which model to use — the saved choice was
 * trusted even though its files never downloaded, and nothing was
 * transcribed. A saved choice is not a downloaded model: the choice
 * is stored when picked, the files download later at transcribe time.
 *
 * The fix asks again when the chosen model has never downloaded — but
 * only for a choice saved in an earlier session. A model confirmed in
 * this session is trusted without asking again, even though its files
 * have not downloaded yet: choosing it, then ending the session
 * (microphone denied, note closed) before any transcription, must not
 * make the next Alt+Ctrl+D ask again. So this test chooses the model
 * in one launch, ends the session by closing the note, relaunches the
 * app — the November 28 state — and only then expects the chooser to
 * ask again, with the notice.
 */

const NOTE_CONTENT = '# Field Notes\n\nIntro paragraph at the top of the note.\n';

function seed(): SeedPaths {
  return seedLibrary([{ name: 'Seeded', files: [{ name: 'Field Notes.md', content: NOTE_CONTENT }] }]);
}

async function openNoteInEditMode(page: import('@playwright/test').Page): Promise<void> {
  await openNotebook(page, 'Seeded');
  await openGridEntry(page, 'Field Notes.md');
  await expect(page.getByRole('heading', { name: 'Field Notes', level: 1 })).toBeVisible({ timeout: 30000 });
  await pressShortcut(page, 'Control+E');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toBeFocused();
}

async function reopenNoteInEditMode(page: import('@playwright/test').Page): Promise<void> {
  // After a relaunch the app restores the last notebook, so the
  // notebook row may already be open — go straight to the note when
  // the Seeded grid is showing instead of looking for its row.
  if ((await page.getByText('Items in Seeded', { exact: true }).count()) === 0) {
    await openNotebook(page, 'Seeded');
  }
  await openGridEntry(page, 'Field Notes.md');
  await expect(page.getByRole('heading', { name: 'Field Notes', level: 1 })).toBeVisible({ timeout: 30000 });
  await pressShortcut(page, 'Control+E');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toBeFocused();
}

async function chooseModel(page: import('@playwright/test').Page): Promise<void> {
  const modelDialog = page.getByRole('dialog', { name: 'Choose a transcription model' });
  await expect(modelDialog).toBeVisible();
  await modelDialog.getByRole('button', { name: 'Download model' }).click();
}

test('the model chooser preselects the larger model', async () => {
  // 1.9.33 retest: the smaller model missed most words (about 5%
  // accurate), so the larger model is now the preselected default.
  const paths = seed();
  const { app, page } = await launchApp(paths.userDataDir, [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
  ]);
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNoteInEditMode(page);
    await pressShortcut(page, 'Control+Alt+D');
    const modelDialog = page.getByRole('dialog', { name: 'Choose a transcription model' });
    await expect(modelDialog).toBeVisible();
    await expect(modelDialog.getByRole('radio', { name: /Larger model/ })).toBeChecked();
    await modelDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(modelDialog).toHaveCount(0);
  } finally {
    await closeApp(app, paths);
  }
});

test('announces dictation start, microphone off and on, and stop', async () => {
  // 1.9.34 retest: dictation no longer announced 'dictation started'
  // or 'dictation stopped' on Ctrl+Alt+D, nor 'microphone on' or
  // 'microphone off' on F9. The start, stop, and microphone messages
  // go through the shared announcer now, so each one lands in the
  // status bar's live region in turn. Stopping starts a real model
  // download in this build — the stop-time announcement here is the
  // download line, which is what the stop produces while the model
  // is not downloaded yet — so the test asserts it and closes: the
  // transcribed result on stop is covered by unit tests with a
  // mocked transcriber, not by a 500 MB download here.
  const paths = seed();
  const { app, page } = await launchApp(paths.userDataDir, [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
  ]);
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNoteInEditMode(page);
    await pressShortcut(page, 'Control+Alt+D');
    await chooseModel(page);
    await chooseMicrophoneIfAsked(page);
    await expect(statusLine(page)).toContainText('Dictating.');

    await pressShortcut(page, 'F9');
    await expect(statusLine(page)).toContainText('Microphone off.');
    await pressShortcut(page, 'F9');
    await expect(statusLine(page)).toContainText('Microphone on.');

    await pressShortcut(page, 'Control+Alt+D');
    await expect(statusLine(page)).toContainText('Downloading the transcription model.');
  } finally {
    await closeApp(app, paths);
  }
});

test('a saved model choice that never downloaded asks again after a relaunch', async () => {
  const paths = seed();
  const fakeMedia = [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
  ];
  let { app, page } = await launchApp(paths.userDataDir, fakeMedia);
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNoteInEditMode(page);

    // First dictation: no model chosen yet, so the chooser asks with
    // no re-ask notice.
    await pressShortcut(page, 'Control+Alt+D');
    const firstChoice = page.getByRole('dialog', { name: 'Choose a transcription model' });
    await expect(firstChoice).toBeVisible();
    await expect(firstChoice.getByText(/has not downloaded yet/)).toHaveCount(0);
    await chooseModel(page);
    // The fake-device flags list two fake microphones, so the picker
    // asks which one to use before dictation starts.
    await chooseMicrophoneIfAsked(page);
    await expect(statusLine(page)).toContainText('Dictating.');

    // Closing the note ends the session and drops the recording, so no
    // transcription starts and the model is never recorded as
    // downloaded — the same state as her November 26 run, where the
    // microphone was denied before anything transcribed.
    await pressShortcut(page, 'Control+W');
    await expect(statusLine(page)).toContainText(
      'Dictation stopped. The note was closed, so the recording was not saved.',
    );

    // Relaunch, without deleting the temp dirs: the choice was saved
    // in the previous launch, but its files never downloaded. This is
    // the November 28 state, and the chooser must ask again — with
    // the notice — instead of dictating with a model that is not
    // there.
    await app.close();
    ({ app, page } = await launchApp(paths.userDataDir, fakeMedia));
    // The relaunched window can take well past the default 5s to set
    // its title on a slow runner, so give the title the same 30s the
    // shell wait uses before the shared wait runs.
    await expect(page).toHaveTitle(/A11y Notebook/, { timeout: 30000 });
    await waitForApp(page);
    await dismissTutorial(page);
    await reopenNoteInEditMode(page);
    // The relaunched app loads its settings asynchronously, and the
    // note can open before that load lands on a slow runner: dictating
    // before it would open the chooser as if no model were chosen at
    // all, with no re-ask notice. Give the load a moment first — the
    // re-ask needs the loaded choice to tell the two cases apart.
    await page.waitForTimeout(3000);
    await pressShortcut(page, 'Control+Alt+D');
    const secondChoice = page.getByRole('dialog', { name: 'Choose a transcription model' });
    await expect(secondChoice).toBeVisible({ timeout: 15000 });
    await expect(secondChoice.getByText(/has not downloaded yet/)).toBeVisible();
    await secondChoice.getByRole('button', { name: 'Cancel' }).click();
    await expect(secondChoice).toHaveCount(0);
  } finally {
    await closeApp(app, paths);
  }
});
