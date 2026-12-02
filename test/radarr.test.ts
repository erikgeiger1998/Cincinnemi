import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';

const root = mkdtempSync(join(tmpdir(), 'cincinnemi-radarr-'));
const config = loadConfig({
  CINCINNEMI_DATA_DIR: join(root, 'data'),
  CINCINNEMI_RADARR_URL: 'http://radarr.test',
  CINCINNEMI_RADARR_KEY: 'key',
});
let db: ReturnType<typeof openDatabase>;
let app: Awaited<ReturnType<typeof createApp>>;
let base = '';
let cookie = '';

before(async () => {
  db = openDatabase(config.dataDir);
  app = await createApp(db, config, { fetch: (async () => new Response('[]', { status: 200 })) as typeof fetch });
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const made = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'correct horse battery', code: app.setupCode }),
  });
  assert.equal(made.status, 200);
  cookie = made.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
});

after(async () => {
  await app.close();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

test('the requests list answers when Radarr is set up', async () => {
  db.prepare("INSERT INTO radarr_requests (tmdb_id, title, requested_at) VALUES (1, 'A film', 0)").run();
  const answer = await fetch(`${base}/api/radarr/requests`, { headers: { cookie } });
  assert.equal(answer.status, 200, await answer.clone().text());
  const body = (await answer.json()) as { enabled: boolean; requests: { title: string }[] };
  assert.equal(body.enabled, true);
  assert.equal(body.requests[0]?.title, 'A film');
});
