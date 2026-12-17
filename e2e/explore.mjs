// Dev aid: open the fixture worktree and print what the app shows.
import { createFixtureRepo, writeAppData, launchApp, stopApp } from "./launch.mjs";
const { repo } = createFixtureRepo();
writeAppData(repo);
const session = await launchApp();
const { browser } = session;
try {
  await browser.$('//*[normalize-space(text())="e2e-feature"]').waitForExist({ timeout: 30000 });
  await browser.$('//*[normalize-space(text())="e2e-feature"]').click();
  await browser.pause(4000);
  console.log((await browser.execute(() => document.body.innerText)).slice(0, 1800));
  await browser.saveScreenshot(process.argv[2] ?? ".superpowers/e2e-explore.png");
} finally {
  await stopApp(session);
}
