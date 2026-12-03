import type { IncomingMessage, ServerResponse } from 'node:http';
import { sessionUser, SESSION_DAYS } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError, parseCookies } from './http.ts';
import type { User } from './users.ts';

const SESSION_COOKIE = 'cincinnemi_session';
const DEVICE_COOKIE = 'cincinnemi_device';

export interface Context {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: string[];
}

type Handler = (context: Context) => Promise<void> | void;
type UserHandler = (context: Context, user: User) => Promise<void> | void;

export function createRouter(db: Db, config: Config, seen: (user: User, req: IncomingMessage) => void = () => {}) {
  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];

  const isHttps = (req: IncomingMessage) =>
    config.trustProxy && String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim() === 'https';

  const serialize = (req: IncomingMessage, name: string, value: string, maxAge: number) => {
    const secure = config.secureCookies === 'always' || (config.secureCookies === 'auto' && isHttps(req));
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  };

  const cookies = {
    session: (req: IncomingMessage) => parseCookies(req.headers.cookie)[SESSION_COOKIE] || undefined,
    device: (req: IncomingMessage) => parseCookies(req.headers.cookie)[DEVICE_COOKIE] || undefined,
    /** An empty token removes the cookie. */
    setSession(req: IncomingMessage, res: ServerResponse, token: string) {
      res.appendHeader('Set-Cookie', serialize(req, SESSION_COOKIE, token, token ? SESSION_DAYS * 86_400 : 0));
    },
    setDevice(req: IncomingMessage, res: ServerResponse, token: string) {
      res.appendHeader('Set-Cookie', serialize(req, DEVICE_COOKIE, token, 365 * 86_400));
    },
  };

  const open = (method: string, pattern: RegExp, handler: Handler) => {
    routes.push({ method, pattern, handler });
  };
  const signedIn = (method: string, pattern: RegExp, handler: UserHandler) =>
    open(method, pattern, (context) => {
      const user = sessionUser(db, cookies.session(context.req));
      if (!user) throw new HttpError(401, 'Sign in to continue.');
      seen(user, context.req);
      return handler(context, user);
    });
  const adminOnly = (method: string, pattern: RegExp, handler: UserHandler) =>
    signedIn(method, pattern, (context, user) => {
      if (!user.isAdmin) throw new HttpError(403, 'Only an administrator can do that.');
      return handler(context, user);
    });

  return { routes, open, signedIn, adminOnly, cookies, isHttps };
}

export type Router = ReturnType<typeof createRouter>;
