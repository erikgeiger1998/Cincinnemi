import { endUserSessions, hashPassword, validateCredentials, validatePassword } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import type { Downloads } from './downloads.ts';
import type { Hardware } from './hardware.ts';
import { HttpError, readJson, sendJson } from './http.ts';
import { addLibrary, browseFolders, describeLibraries, listLibraries, removeLibrary } from './libraries.ts';
import type { Library } from './library.ts';
import type { Transcoder } from './playback.ts';
import { Radarr, radarrConfigured } from './radarr.ts';
import type { Router } from './router.ts';
import type { Scanner } from './scanner.ts';
import { publicSettings, updateSettings } from './settings.ts';
import {
  adminCount, cleanName, findUser, forgetUserDevices, listUsers, validAvatar,
} from './users.ts';

interface Services {
  library: Library;
  scanner: Scanner;
  transcoder: Transcoder;
  downloads: Downloads;
  hardware: () => Hardware;
  /** Tests the graphics card again after a settings change. */
  redetect: () => Promise<void>;
  /** Applies a changed scan interval. */
  reschedule: () => void;
}

/** Managing people, library folders, scans and server settings. */
export function adminRoutes(router: Router, db: Db, config: Config, services: Services) {
  const { adminOnly } = router;
  const { library, scanner, transcoder, downloads, hardware, redetect, reschedule } = services;

  // ---- People ----

  const existing = (id: string | undefined) => {
    const user = findUser(db, Number(id));
    if (!user) throw new HttpError(404, 'That account no longer exists.');
    return user;
  };

  adminOnly('GET', /^\/api\/users$/, ({ res }) => sendJson(res, 200, listUsers(db)));

  adminOnly('POST', /^\/api\/users$/, async ({ req, res }) => {
    const { username, password, isAdmin, name, avatar } = await readJson(req);
    const problem = validateCredentials(username, password);
    if (problem) throw new HttpError(400, problem);
    const display = name === undefined || name === '' ? null : cleanName(name);
    if (name && !display) throw new HttpError(400, 'Profile names use 1 to 32 characters.');
    if (avatar !== undefined && !validAvatar(avatar)) throw new HttpError(400, 'Choose one of the pictures.');
    const hash = await hashPassword(password as string);
    const result = db
      .prepare(
        `INSERT INTO users (username, password_hash, is_admin, display_name, avatar, created_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING`,
      )
      .run(
        username as string,
        hash,
        isAdmin === true ? 1 : 0,
        display,
        (avatar as number | undefined) ?? listUsers(db).length % 12,
        Date.now(),
      );
    if (!result.changes) throw new HttpError(409, 'That username is taken.');
    sendJson(res, 201, findUser(db, Number(result.lastInsertRowid)));
  });

  adminOnly('PATCH', /^\/api\/users\/(\d+)$/, async ({ req, res, params }, me) => {
    const user = existing(params[0]);
    const { name, avatar, isAdmin, password } = await readJson(req);
    // Validate everything before changing anything.
    const display = name === undefined ? undefined : cleanName(name);
    if (display === null) throw new HttpError(400, 'Profile names use 1 to 32 characters.');
    if (avatar !== undefined && !validAvatar(avatar)) throw new HttpError(400, 'Choose one of the pictures.');
    if (isAdmin !== undefined && typeof isAdmin !== 'boolean') throw new HttpError(400, 'Invalid role.');
    const newPassword = password === undefined || password === '' ? null : password;
    if (newPassword !== null) {
      const problem = validatePassword(newPassword);
      if (problem) throw new HttpError(400, problem);
      if (user.id === me.id) throw new HttpError(400, 'Change your own password under Profile.');
    }
    const hash = newPassword === null ? null : await hashPassword(newPassword as string);
    if (isAdmin === false && user.isAdmin) {
      if (user.id === me.id) throw new HttpError(400, 'You cannot remove your own administrator role.');
      if (adminCount(db) <= 1) throw new HttpError(400, 'The server needs at least one administrator.');
    }
    db.prepare(
      `UPDATE users SET display_name = COALESCE(?, display_name), avatar = COALESCE(?, avatar),
         is_admin = COALESCE(?, is_admin), password_hash = COALESCE(?, password_hash) WHERE id = ?`,
    ).run(
      display ?? null,
      (avatar as number | undefined) ?? null,
      isAdmin === undefined ? null : Number(isAdmin),
      hash,
      user.id,
    );
    if (hash) {
      endUserSessions(db, user.id);
      forgetUserDevices(db, user.id);
      await transcoder.stopUser(user.id);
    }
    sendJson(res, 200, findUser(db, user.id));
  });

  adminOnly('DELETE', /^\/api\/users\/(\d+)$/, async ({ res, params }, me) => {
    const user = existing(params[0]);
    if (user.id === me.id) throw new HttpError(400, 'You cannot delete your own account.');
    await transcoder.stopUser(user.id);
    await downloads.cancelUser(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    sendJson(res, 200, { ok: true });
  });

  // ---- Libraries and scans ----

  adminOnly('GET', /^\/api\/folders$/, async ({ res, url }) => {
    sendJson(res, 200, await browseFolders(config, url.searchParams.get('path')));
  });

  adminOnly('GET', /^\/api\/libraries$/, async ({ res }) => sendJson(res, 200, await describeLibraries(db)));

  adminOnly('POST', /^\/api\/libraries$/, async ({ req, res }) => {
    const { kind, path } = await readJson(req);
    const added = await addLibrary(db, config, kind, path);
    void scanner.scan(added.id);
    sendJson(res, 201, added);
  });

  adminOnly('DELETE', /^\/api\/libraries\/(\d+)$/, ({ res, params }) => {
    removeLibrary(db, Number(params[0]));
    sendJson(res, 200, { ok: true });
  });

  adminOnly('GET', /^\/api\/scan$/, ({ res }) => {
    sendJson(res, 200, {
      ...scanner.status,
      problems: scanner.status.problems.slice(0, 100),
      counts: library.counts(),
    });
  });

  adminOnly('POST', /^\/api\/scan$/, async ({ req, res }) => {
    const { libraryId, refresh } = await readJson(req);
    if (libraryId !== undefined && !listLibraries(db).some((l) => l.id === libraryId)) {
      throw new HttpError(404, 'That library no longer exists.');
    }
    const id = libraryId as number | undefined;
    void (refresh === true ? scanner.refresh(id) : scanner.scan(id));
    sendJson(res, 202, { ok: true });
  });

  // ---- Settings ----

  const settings = () => ({ ...publicSettings(config), hardware: hardware() });

  adminOnly('GET', /^\/api\/settings$/, ({ res }) => sendJson(res, 200, settings()));

  adminOnly('PATCH', /^\/api\/settings$/, async ({ req, res }) => {
    const body = await readJson(req);
    const hadKey = Boolean(config.tmdbKey);
    const language = config.tmdbLanguage;
    updateSettings(db, config, body);
    if (body.radarrMaxGb !== undefined && radarrConfigured(config)) {
      await new Radarr(config).limitSize(config.radarrMaxGb);
    }
    reschedule();
    if (body.hwaccel !== undefined) await redetect();
    // A new key looks up what is missing; a new language replaces the descriptions.
    if (config.tmdbKey && config.tmdbLanguage !== language) void scanner.refresh();
    else if (config.tmdbKey && (!hadKey || body.tmdbKey !== undefined)) void scanner.scan();
    sendJson(res, 200, settings());
  });
}
