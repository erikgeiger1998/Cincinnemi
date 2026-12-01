import { randomBytes } from 'node:crypto';
import { createApp } from './app.ts';
import { endUserSessions, hashPassword } from './auth.ts';
import { forgetUserDevices } from './users.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db.ts';
import { listLibraries } from './libraries.ts';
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
  forgetUserDevices(db, user.id);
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

// Background work reports its own errors. Anything that still escapes is logged, and the
// people who are watching are not cut off.
process.on('unhandledRejection', (error) => console.error('Unexpected error:', error));

app.server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Port ${config.port} is already in use. Set CINCINNEMI_PORT to another one.`
      : `The server could not start: ${error.message}`,
  );
  process.exit(1);
});

app.server.listen(config.port, config.host, () => {
  console.log(`Cincinnemi is listening on http://${config.host}:${config.port}`);
  if (app.setupCode) console.log(`\n  First-time setup code: ${app.setupCode}\n`);
  if (!listLibraries(db).length) console.warn('No library folders yet. Add them under Settings → Libraries.');
  app.start();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => {
      db.close();
      process.exit(0);
    });
  });
}
