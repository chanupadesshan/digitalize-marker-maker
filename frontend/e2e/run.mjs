// npm run test:browser - starts a throwaway copy of the app in Docker, clicks through it in Chrome or Edge, and
// removes it again. The app that is running for real, and its data, are not touched.
//   KEEP=1 leaves the copy running afterwards (http://127.0.0.1:5199, tester / throwaway-test-only).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const url = 'http://127.0.0.1:5199';
const env = { ...process.env, POSTGRES_PASSWORD: 'throwaway-super', APP_DB_PASSWORD: 'throwaway-app' };
const compose = (...args) => spawnSync('docker', ['compose', '-p', 'markerplan-e2e', '-f', 'docker-compose.yml', '-f', 'frontend/e2e/compose.yml', ...args],
  { cwd: root, env, stdio: 'inherit' }).status;
const remove = () => compose('down', '--volumes', '--remove-orphans', '--rmi', 'local');

async function up() {
  remove();   // left over from a run that was stopped
  if (compose('up', '-d', '--build')) throw new Error('The test copy of the app could not be started (is Docker running?).');
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${url}/api/me`).then((r) => r.status === 401, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  compose('logs', '--tail', '50');
  throw new Error('The test copy of the app does not answer.');
}

let status = 1;
try {
  await up();
  status = spawnSync(process.execPath, ['--test', 'e2e/*.test.mjs'], { cwd: `${root}/frontend`, env: { ...env, E2E_URL: url }, stdio: 'inherit' }).status;
  if (status) compose('logs', '--tail', '30', 'backend', 'frontend');
} finally {
  if (process.env.KEEP) console.log(`The test copy is still running at ${url}`);
  else remove();
}
process.exit(status);
