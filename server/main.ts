import { randomBytes } from 'node:crypto';
import { createApp } from './app.ts';
import { endUserSessions, hashPassword } from './auth.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db.ts';
import { run } from './media.ts';

const config = loadConfig();
const db = openDatabase(config.dataDir);

const [command, argument] = process.argv.slice(2);
if (command === 'reset-password') {
  const user = db.prepare('SELECT id FROM users WHERE username = ?').get(argument ?? '') as
    | { id: number }
    | undefined;
  if (!user) {
    console.error('Usage: node server/main.ts reset-password <existing username>');
    process.exit(1);
  }
  const password = randomBytes(15).toString('base64url');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), user.id);
  endUserSessions(db, user.id);
  console.log(`New password for ${argument}: ${password}\nSign in and change it in Settings.`);
  process.exit(0);
}

for (const tool of [config.ffmpeg, config.ffprobe]) {
  await run(tool, ['-version']).catch(() => {
    console.error(`Cannot run "${tool}". Install FFmpeg and try again.`);
    process.exit(1);
  });
}

const app = await createApp(db, config);

app.server.listen(config.port, config.host, () => {
  console.log(`Cincinnemi is listening on http://${config.host}:${config.port}`);
  if (app.setupCode) console.log(`\n  First-time setup code: ${app.setupCode}\n`);
  if (!config.movieDirs.length && !config.showDirs.length) {
    console.warn('No media folders configured. Set CINCINNEMI_MOVIES and CINCINNEMI_SHOWS.');
    return;
  }
  void app.scanner.scan();
  if (config.scanIntervalMinutes) {
    setInterval(() => void app.scanner.scan(), config.scanIntervalMinutes * 60_000).unref();
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => {
      db.close();
      process.exit(0);
    });
  });
}
