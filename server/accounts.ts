import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createSession, endSession, endUserSessions, hashPassword, RateLimiter, safeEqual, sessionUser,
  validateCredentials, validatePassword, verifyPassword,
} from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError, readJson, sendJson } from './http.ts';
import type { Router } from './router.ts';
import {
  cleanName, deviceProfiles, findUser, forgetProfile, forgetUserDevices, mergePreferences, newDeviceToken,
  rememberProfile, validAvatar, type User,
} from './users.ts';

/** What the "Who's watching?" screen needs to know about a profile. */
const toProfile = ({ id, username, name, avatar, isAdmin }: User) => ({
  id, username, name, avatar, needsPassword: isAdmin,
});

/** Setup, signing in and out, switching profiles and managing your own account. */
export async function accountRoutes(
  router: Router,
  db: Db,
  config: Config,
  onLanguageChange: () => void,
  onSignIn: (userId: number, req: IncomingMessage) => void = () => {},
) {
  const { open, signedIn, cookies } = router;
  const userCount = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  /** Proves that whoever creates the first account can read the server's log. */
  const setupCode = userCount() === 0 ? randomBytes(9).toString('base64url') : null;
  // Verifying against this keeps unknown usernames as slow as known ones.
  const decoyHash = await hashPassword(randomBytes(16).toString('hex'));

  const perAddress = new RateLimiter(40, 15 * 60_000);
  const perAccount = new RateLimiter(10, 15 * 60_000);

  const clientAddress = (req: IncomingMessage) => {
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '') : '';
    // The last entry is the one added by your own proxy; earlier ones can be forged.
    return forwarded.split(',').at(-1)!.trim() || req.socket.remoteAddress || 'unknown';
  };

  /** True for a request from this very computer, and never behind a proxy. */
  const fromThisComputer = (req: IncomingMessage) =>
    config.localSetup &&
    !config.trustProxy &&
    !req.headers['x-forwarded-for'] &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');

  const signIn = (req: IncomingMessage, res: ServerResponse, userId: number) => {
    const previous = cookies.session(req);
    if (previous) endSession(db, previous);
    const device = cookies.device(req) ?? newDeviceToken();
    rememberProfile(db, device, userId);
    cookies.setDevice(req, res, device);
    cookies.setSession(req, res, createSession(db, userId));
    onSignIn(userId, req);
    sendJson(res, 200, { ok: true });
  };

  open('GET', /^\/api\/status$/, ({ req, res }) => {
    const user = sessionUser(db, cookies.session(req));
    let device = cookies.device(req);
    // Sessions that predate profiles are remembered the first time they are seen.
    if (user && !deviceProfiles(db, device).some((p) => p.id === user.id)) {
      device ??= newDeviceToken();
      rememberProfile(db, device, user.id);
      cookies.setDevice(req, res, device);
    }
    sendJson(res, 200, {
      setupRequired: userCount() === 0,
      // The desktop app creates the first account from the same computer, so no code is asked for.
      setupCodeNeeded: !fromThisComputer(req),
      user,
      profiles: deviceProfiles(db, device).map(toProfile),
      tmdb: Boolean(config.tmdbKey),
      downloads: config.allowDownloads,
    });
  });

  open('POST', /^\/api\/setup$/, async ({ req, res }) => {
    if (userCount() > 0) throw new HttpError(409, 'This server is already set up.');
    if (!perAddress.allow(clientAddress(req))) throw new HttpError(429, 'Too many attempts. Try again later.');
    const { code, username, password } = await readJson(req);
    if (!fromThisComputer(req) && (!setupCode || typeof code !== 'string' || !safeEqual(code.trim(), setupCode))) {
      throw new HttpError(403, 'That setup code is not correct. It is printed in the server log.');
    }
    const problem = validateCredentials(username, password);
    if (problem) throw new HttpError(400, problem);
    const hash = await hashPassword(password as string);
    const result = db
      .prepare(
        `INSERT INTO users (username, password_hash, is_admin, created_at)
         SELECT ?, ?, 1, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
      )
      .run(username as string, hash, Date.now());
    if (!result.changes) throw new HttpError(409, 'This server is already set up.');
    signIn(req, res, Number(result.lastInsertRowid));
  });

  open('POST', /^\/api\/login$/, async ({ req, res }) => {
    const { username, password } = await readJson(req);
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 200) {
      throw new HttpError(400, 'Enter your username and password.');
    }
    const address = clientAddress(req);
    const account = `${address}|${username.toLowerCase().slice(0, 64)}`;
    if (!perAddress.allow(address) || !perAccount.allow(account)) {
      throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    }
    const row = db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username.trim()) as
      | { id: number; password_hash: string }
      | undefined;
    const correct = await verifyPassword(password, row?.password_hash ?? decoyHash);
    if (!row || !correct) {
      console.warn(`Failed sign-in from ${address}`);
      throw new HttpError(401, 'Wrong username or password.');
    }
    perAccount.reset(account);
    perAddress.forgive(address);
    signIn(req, res, row.id);
  });

  /** One click to a profile already used on this device. Administrators always type a password. */
  open('POST', /^\/api\/profiles\/switch$/, async ({ req, res }) => {
    const { userId } = await readJson(req);
    const profile = deviceProfiles(db, cookies.device(req)).find((p) => p.id === userId);
    if (!profile) throw new HttpError(403, 'Sign in with a password to use this profile.');
    if (profile.isAdmin) throw new HttpError(403, 'Enter the password for this profile.');
    signIn(req, res, profile.id);
  });

  /** Returns to the profile screen while keeping the profiles on this device. */
  open('POST', /^\/api\/profiles\/leave$/, ({ req, res }) => {
    const current = cookies.session(req);
    if (current) endSession(db, current);
    cookies.setSession(req, res, '');
    sendJson(res, 200, { ok: true });
  });

  open('DELETE', /^\/api\/profiles\/(\d+)$/, ({ req, res, params }) => {
    const id = Number(params[0]);
    const device = cookies.device(req);
    if (device) forgetProfile(db, device, id);
    const current = cookies.session(req);
    if (current && sessionUser(db, current)?.id === id) {
      endSession(db, current);
      cookies.setSession(req, res, '');
    }
    sendJson(res, 200, { ok: true });
  });

  /** Signs out completely: this profile will need its password again here. */
  open('POST', /^\/api\/logout$/, ({ req, res }) => {
    const current = cookies.session(req);
    const user = sessionUser(db, current);
    const device = cookies.device(req);
    if (user && device) forgetProfile(db, device, user.id);
    if (current) endSession(db, current);
    cookies.setSession(req, res, '');
    sendJson(res, 200, { ok: true });
  });

  signedIn('PATCH', /^\/api\/me$/, async ({ req, res }, user) => {
    const { name, avatar, preferences } = await readJson(req);
    const nextName = name === undefined ? user.name : cleanName(name);
    if (nextName === null) throw new HttpError(400, 'Profile names use 1 to 32 characters.');
    if (avatar !== undefined && !validAvatar(avatar)) throw new HttpError(400, 'Choose one of the pictures.');
    const nextPreferences =
      preferences === undefined ? user.preferences : mergePreferences(user.preferences, preferences);
    if (!nextPreferences) throw new HttpError(400, 'Those preferences are not valid.');
    db.prepare('UPDATE users SET display_name = ?, avatar = ?, preferences = ? WHERE id = ?').run(
      nextName,
      (avatar as number | undefined) ?? user.avatar,
      JSON.stringify(nextPreferences),
      user.id,
    );
    if (nextPreferences.appLanguage !== user.preferences.appLanguage) onLanguageChange();
    sendJson(res, 200, findUser(db, user.id));
  });

  signedIn('POST', /^\/api\/password$/, async ({ req, res }, user) => {
    const { current, next } = await readJson(req);
    if (!perAccount.allow(`password|${user.id}`)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as {
      password_hash: string;
    };
    if (typeof current !== 'string' || !(await verifyPassword(current, row.password_hash))) {
      throw new HttpError(403, 'Your current password is not correct.');
    }
    const problem = validatePassword(next);
    if (problem) throw new HttpError(400, problem);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(next as string), user.id);
    endUserSessions(db, user.id, cookies.session(req));
    forgetUserDevices(db, user.id, cookies.device(req));
    sendJson(res, 200, { ok: true });
  });

  return { setupCode };
}
