import type { IncomingMessage } from 'node:http';
import type { Db } from './db.ts';
import type { User } from './users.ts';

/** How long the history is kept. */
export const KEEP_DAYS = 30;
/** Players report every ten seconds; one that has been silent this long has stopped. */
const SILENT = 35_000;
const ONLINE = 5 * 60_000;

export type Action =
  | 'signin' | 'search' | 'play' | 'download' | 'listed' | 'liked' | 'disliked' | 'request' | 'cancel' | 'delete' | 'move';

/** A short name for the device a request came from. */
export function deviceName(req: IncomingMessage): string {
  const agent = String(req.headers['user-agent'] ?? '');
  if (/web0s|webos/i.test(agent)) return 'LG TV';
  if (/dart/i.test(agent)) return 'App';
  if (/android.*tv|smart-?tv|googletv/i.test(agent)) return 'TV';
  if (/iphone/i.test(agent)) return 'iPhone';
  if (/ipad/i.test(agent)) return 'iPad';
  if (/android/i.test(agent)) return 'Android';
  if (/windows/i.test(agent)) return 'Windows';
  if (/macintosh/i.test(agent)) return 'Mac';
  if (/linux/i.test(agent)) return 'Linux';
  return '';
}

interface Watching {
  userId: number;
  itemId: number;
  title: string;
  device: string;
  position: number;
  duration: number;
  paused: boolean;
  converting: boolean;
  at: number;
}

/** Who is here, what is playing right now, and what happened lately. For administrators. */
export class Activity {
  #db: Db;
  #now: () => number;
  #watching = new Map<string, Watching>();
  #seen = new Map<number, { at: number; device: string }>();

  constructor(db: Db, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  seen(user: User, req: IncomingMessage): void {
    this.#seen.set(user.id, { at: this.#now(), device: deviceName(req) });
  }

  /**
   * Adds to the history. A repeat within `merge` milliseconds updates the last entry instead:
   * of the same title, or for `latest`, of whatever was last typed.
   */
  log(userId: number, action: Action, title = '', merge = 0, latest = false): void {
    const now = this.#now();
    if (merge) {
      const last = this.#db
        .prepare('SELECT id, title, at FROM activity WHERE user_id = ? AND action = ? ORDER BY at DESC, id DESC LIMIT 1')
        .get(userId, action) as { id: number; title: string; at: number } | undefined;
      if (last && now - last.at < merge && (latest || last.title === title)) {
        this.#db.prepare('UPDATE activity SET title = ?, at = ? WHERE id = ?').run(title, now, last.id);
        return;
      }
    }
    this.#db.prepare('INSERT INTO activity (user_id, action, title, at) VALUES (?, ?, ?, ?)').run(userId, action, title, now);
    this.#db.prepare('DELETE FROM activity WHERE at < ?').run(now - KEEP_DAYS * 86_400_000);
  }

  /** A film was started, or its position reported. */
  watching(
    user: User,
    req: IncomingMessage,
    entry: { itemId: number; title: string; position: number; duration: number; converting?: boolean },
  ): void {
    const device = deviceName(req);
    const key = `${user.id}|${req.headers.cookie ?? ''}`;
    const before = this.#watching.get(key);
    const same = before?.itemId === entry.itemId;
    this.#watching.set(key, {
      ...entry,
      userId: user.id,
      device,
      converting: entry.converting ?? (same ? before.converting : false),
      // The same place reported twice means the picture is standing still.
      paused: entry.converting === undefined && same && Math.abs(before.position - entry.position) < 1,
      at: this.#now(),
    });
  }

  forgetItem(itemId: number): void {
    for (const [key, entry] of this.#watching) if (entry.itemId === itemId) this.#watching.delete(key);
  }

  report() {
    const now = this.#now();
    for (const [key, entry] of this.#watching) if (now - entry.at > SILENT) this.#watching.delete(key);
    const people = this.#db
      .prepare('SELECT id, COALESCE(display_name, username) AS name FROM users ORDER BY name')
      .all() as { id: number; name: string }[];
    const name = new Map(people.map((person) => [person.id, person.name]));
    return {
      watching: [...this.#watching.values()]
        .filter((entry) => name.has(entry.userId))
        .map(({ at: _, ...entry }) => ({ ...entry, name: name.get(entry.userId)! })),
      people: people.map((person) => {
        const seen = this.#seen.get(person.id);
        return {
          ...person,
          online: Boolean(seen && now - seen.at < ONLINE),
          seenAt: seen?.at ?? null,
          device: seen?.device ?? '',
        };
      }),
      history: this.#db
        .prepare(
          `SELECT a.id, a.action, a.title, a.at, COALESCE(u.display_name, u.username) AS name
           FROM activity a JOIN users u ON u.id = a.user_id ORDER BY a.at DESC, a.id DESC LIMIT 200`,
        )
        .all() as { id: number; action: Action; title: string; at: number; name: string }[],
      keepDays: KEEP_DAYS,
    };
  }
}
