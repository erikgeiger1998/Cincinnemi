/** What only the administrator sees: disk space, deleting movies, and what people are doing. */
import { useEffect, useState } from 'react';
import { api, type ActivityReport, type Deletion, type StorageReport } from './api.ts';
import { Art, Link, Spinner } from './components.tsx';
import { clock, size } from './format.ts';
import { useApi } from './hooks.ts';
import { language, t } from './i18n.ts';
import { Modal } from './media.tsx';
import { inStoreApp } from './store.ts';

const when = (at: number) =>
  new Date(at).toLocaleString(language(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---- Storage ----

type Movie = StorageReport['movies'][number];
/** A movie waiting to be deleted, with what that would remove once the server has said. */
type Doomed = { movie: Movie; plan?: Deletion; problem?: string };

const named = (movie: Movie) => (movie.year ? `${movie.title} (${movie.year})` : movie.title);

export function StorageSettings() {
  const { data, error, reload } = useApi<StorageReport>('/storage');
  const [text, setText] = useState('');
  const [order, setOrder] = useState<'size' | 'title' | 'added'>('size');
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [doomed, setDoomed] = useState<Doomed[] | null>(null);
  /** How many have been dealt with while deleting. */
  const [done, setDone] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  if (!data) return error ? <p className="error">{error}</p> : <Spinner />;

  const wanted = text.trim().toLowerCase();
  const movies = data.movies
    .filter((movie) => movie.title.toLowerCase().includes(wanted) || movie.path.toLowerCase().includes(wanted))
    .sort((a, b) =>
      order === 'title' ? a.title.localeCompare(b.title, language()) :
      order === 'added' ? b.addedAt - a.addedAt : (b.bytes ?? 0) - (a.bytes ?? 0),
    );
  const roots = data.disks.flatMap((disk) => disk.folders.map((folder) => folder.path));
  /** Where a movie is, starting from its library folder. */
  const place = (path: string) => {
    const root = roots.find((r) => path.startsWith(r) && /[\\/]/.test(path.charAt(r.length)));
    return root ? `${root.split(/[\\/]/).pop()}${path.slice(root.length)}` : path;
  };

  const chosen = data.movies.filter((movie) => selected.has(movie.id));
  const total = (list: Movie[]) => list.reduce((sum, movie) => sum + (movie.bytes ?? 0), 0);
  const all = movies.length > 0 && movies.every((movie) => selected.has(movie.id));
  const select = (ids: number[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };

  /** Shows what would be removed before anything is. */
  const ask = async (list: Movie[]) => {
    setMessage(null);
    setDoomed(list.map((movie) => ({ movie })));
    const planned: Doomed[] = [];
    for (const movie of list) {
      try {
        planned.push({ movie, plan: await api<Deletion>(`/storage/movies/${movie.id}`) });
      } catch (e) {
        planned.push({ movie, problem: (e as Error).message });
      }
    }
    // Closing the window while this was being worked out leaves it closed.
    setDoomed((now) => (now?.[0]?.movie.id === list[0]?.id ? planned : now));
  };

  const ready = doomed?.filter((entry) => entry.plan?.writable) ?? [];
  const checking = doomed?.some((entry) => !entry.plan && !entry.problem) ?? false;

  const remove = async () => {
    const failures: string[] = [];
    const warnings = new Set<string>();
    const gone: number[] = [];
    for (const [index, { movie }] of ready.entries()) {
      setDone(index);
      try {
        const { warning } = await api<{ warning: string | null }>(`/storage/movies/${movie.id}`, { method: 'DELETE' });
        gone.push(movie.id);
        if (warning) warnings.add(t(warning));
      } catch (e) {
        failures.push(`${named(movie)}: ${(e as Error).message}`);
      }
    }
    select(gone, false);
    setDone(null);
    setDoomed(null);
    const problems = [...failures, ...warnings];
    setMessage({
      text: [t('Movies deleted: {count}', { count: gone.length }), ...problems].join(' · '),
      failed: problems.length > 0,
    });
    reload();
  };

  return (
    <>
      <section className="panel">
        <h2>{t('Disk space')}</h2>
        {data.disks.length === 0 && <p className="muted">{t('No libraries yet.')}</p>}
        {data.disks.map((disk) => (
          <div className="disk" key={disk.folders[0]!.path}>
            {disk.total === null || disk.free === null ? (
              <p className="error">{t('This folder is not available. Check that your media storage is mounted.')}</p>
            ) : (
              <>
                <p>
                  <strong>{t('{free} free', { free: size(disk.free) })}</strong>{' '}
                  <span className="muted">
                    {t('{used} used of {total}', { used: size(disk.total - disk.free), total: size(disk.total) })}
                  </span>
                </p>
                <meter min={0} max={disk.total} value={disk.total - disk.free} />
              </>
            )}
            <ul>
              {disk.folders.map((folder) => (
                <li key={`${folder.kind} ${folder.path}`}>
                  <code>{folder.path}</code>
                  <small>
                    {folder.kind === 'movies' ? t('Movies') : t('Shows')} · {size(folder.bytes)}
                    {disk.total !== null && !folder.writable && ` · ${t('Read-only')}`}
                  </small>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {data.disks.length > 1 || (data.disks[0]?.folders.length ?? 0) > 1 ? (
          <p className="muted">
            <small>{t('Folders on the same disk share its free space.')}</small>
          </p>
        ) : null}
      </section>

      <section className="panel">
        <h2>{t('Downloaded movies')}</h2>
        <p className="muted">
          {t('{count} movies, {size}', { count: data.movies.length, size: size(total(data.movies)) })}.{' '}
          {t('Deleting removes the files from the disk. This cannot be undone.')}
        </p>
        {message && (
          <p className={message.failed ? 'error' : 'success'} role="status">
            {message.text}
          </p>
        )}
        <div className="filters">
          <input
            type="search"
            value={text}
            placeholder={t('Find a movie')}
            aria-label={t('Find a movie')}
            onChange={(e) => setText(e.target.value)}
          />
          <select value={order} aria-label={t('Sort by')} onChange={(e) => setOrder(e.target.value as typeof order)}>
            <option value="size">{t('Largest first')}</option>
            <option value="added">{t('Newest first')}</option>
            <option value="title">{t('Title')}</option>
          </select>
        </div>
        <div className="bulk">
          <label>
            <input type="checkbox" checked={all} onChange={() => select(movies.map((movie) => movie.id), !all)} />
            {t('Select all')}
          </label>
          <span className="muted">
            {chosen.length > 0 && t('Selected: {count} ({size})', { count: chosen.length, size: size(total(chosen)) })}
          </span>
          <button type="button" className="button small danger" disabled={!chosen.length} onClick={() => ask(chosen)}>
            {t('Delete selected')}
          </button>
        </div>
        <ul className="libraries movies">
          {movies.map((movie) => (
            <li key={movie.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.has(movie.id)}
                  onChange={(e) => select([movie.id], e.target.checked)}
                />
                <Art src={movie.poster} title={movie.title} />
                <span>
                  <strong>{named(movie)}</strong>
                  <small>
                    {size(movie.bytes ?? 0)} · <code>{place(movie.path)}</code>
                  </small>
                </span>
              </label>
              <button type="button" className="button small" onClick={() => ask([movie])}>
                {t('Delete')}
              </button>
            </li>
          ))}
        </ul>
        {movies.length === 0 && <p className="muted">{t('No movies found.')}</p>}
      </section>

      {doomed && (
        <Modal title={t('Delete movies')} close={() => done === null && setDoomed(null)}>
          <div className="confirm-delete">
            {checking ? (
              <Spinner />
            ) : (
              <>
                <p>
                  {t('These will be deleted from the disk ({size}). This cannot be undone.', {
                    size: size(ready.reduce((sum, entry) => sum + entry.plan!.bytes, 0)),
                  })}
                </p>
                <ul>
                  {doomed.map(({ movie, plan, problem }) => (
                    <li key={movie.id}>
                      <strong>{named(movie)}</strong>
                      {plan && (
                        <small>
                          {plan.folder ? (
                            <>
                              {t('Whole folder')}: <code>{place(plan.folder)}</code>
                            </>
                          ) : (
                            plan.files.map((file) => file.path.split(/[\\/]/).pop()).join(', ')
                          )}
                        </small>
                      )}
                      {plan && !plan.writable && (
                        <small className="error">
                          {t('The server is not allowed to delete from this folder. Make the media folder writable for it first.')}
                        </small>
                      )}
                      {problem && <small className="error">{t(problem)}</small>}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="actions">
              <button
                type="button"
                className="button danger"
                disabled={checking || done !== null || !ready.length}
                onClick={remove}
              >
                {done === null
                  ? t('Delete permanently')
                  : t('Deleting {number} of {count}…', { number: done + 1, count: ready.length })}
              </button>
              <button type="button" className="button" disabled={done !== null} onClick={() => setDoomed(null)}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---- Activity ----

const ACTIONS: Record<string, () => string> = {
  signin: () => t('Signed in'),
  search: () => t('Searched for'),
  play: () => t('Watched'),
  download: () => t('Downloaded'),
  listed: () => t('Added to My List'),
  liked: () => t('Liked'),
  disliked: () => t('Disliked'),
  request: () => t('Requested'),
  cancel: () => t('Cancelled the request for'),
  delete: () => t('Deleted from the disk'),
};

export function ActivitySettings() {
  const { data, error, reload } = useApi<ActivityReport>('/activity');
  const [person, setPerson] = useState('');
  const requests = useApi<{ enabled: boolean }>('/radarr/requests').data?.enabled && !inStoreApp();

  useEffect(() => {
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [reload]);

  if (!data) return error ? <p className="error">{error}</p> : <Spinner />;
  const history = data.history.filter(
    (entry) => (!person || entry.name === person) && !(inStoreApp() && (entry.action === 'request' || entry.action === 'cancel')),
  );

  return (
    <>
      <section className="panel">
        <h2>{t('Watching now')}</h2>
        {data.watching.length === 0 && <p className="muted">{t('Nothing is playing.')}</p>}
        <ul className="libraries">
          {data.watching.map((entry, index) => (
            <li key={`${entry.userId} ${entry.itemId} ${index}`}>
              <div>
                <strong>{entry.name}</strong>
                <span>{entry.title}</span>
                <small>
                  {entry.paused ? t('Paused') : t('Playing')} · {clock(entry.position)}
                  {entry.duration > 0 && ` / ${clock(entry.duration)}`}
                  {entry.device && ` · ${entry.device}`}
                  {entry.converting && ` · ${t('Converting')}`}
                </small>
              </div>
              {entry.duration > 0 && <progress max={entry.duration} value={entry.position} />}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2>{t('People')}</h2>
        <ul className="libraries">
          {data.people.map((someone) => (
            <li key={someone.id}>
              <div>
                <strong>{someone.name}</strong>
                <small>
                  {someone.online ? t('Online') : someone.seenAt ? t('Last seen {time}', { time: when(someone.seenAt) }) : t('Not seen since the server started')}
                  {someone.online && someone.device && ` · ${someone.device}`}
                </small>
              </div>
            </li>
          ))}
        </ul>
        {requests && (
          <p>
            <Link to="/requests" className="button small">
              {t('See everyone’s requests')}
            </Link>
          </p>
        )}
      </section>

      <section className="panel">
        <h2>{t('History')}</h2>
        <p className="muted">{t('The last {days} days.', { days: data.keepDays })}</p>
        <div className="filters">
          <select value={person} aria-label={t('Person')} onChange={(e) => setPerson(e.target.value)}>
            <option value="">{t('Everyone')}</option>
            {data.people.map((someone) => (
              <option key={someone.id} value={someone.name}>
                {someone.name}
              </option>
            ))}
          </select>
        </div>
        {history.length === 0 && <p className="muted">{t('Nothing yet.')}</p>}
        <ul className="history">
          {history.map((entry) => (
            <li key={entry.id}>
              <small>{when(entry.at)}</small>
              <span>
                <strong>{entry.name}</strong> · {ACTIONS[entry.action]?.() ?? entry.action}
                {entry.title && ` · ${entry.title}`}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
