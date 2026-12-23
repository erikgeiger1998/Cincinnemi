/** What only the administrator sees: disk space, deleting movies, and what people are doing. */
import { useEffect, useState } from 'react';
import { api, type ActivityReport, type Deletion, type StorageReport, type StoredFile, type StoredShow } from './api.ts';
import { Art, Link, Spinner } from './components.tsx';
import { clock, languageName, size } from './format.ts';
import { useApi } from './hooks.ts';
import { language, t } from './i18n.ts';
import { Modal } from './media.tsx';
import { inStoreApp } from './store.ts';
import { useRequesting } from './requesting.ts';

const when = (at: number) =>
  new Date(at).toLocaleString(language(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---- Storage ----

type Movie = StorageReport['movies'][number];
/** A movie waiting to be deleted, with what that would remove once the server has said. */
type Doomed = {
  movie: Movie;
  plan?: Deletion;
  problem?: string;
  /** Of a movie in several languages: the files to keep. */
  keep?: number[];
};

const spokenIn = (file: StoredFile) => file.languages.map(languageName).join(', ') || t('Unknown language');
/** The hidden folder a version in another language is in, spelled out, as file browsers do not show it. */
const Hidden = ({ file }: { file: StoredFile }) =>
  file.hidden ? (
    <>
      {t('Hidden folder')}: <code>{file.hidden}</code>
    </>
  ) : null;

const named = (movie: Movie) => (movie.year ? `${movie.title} (${movie.year})` : movie.title);

interface Misfiled {
  key: string;
  folder: boolean;
  title: string;
  from: string;
  root: string;
  episodes: number;
  bytes: number;
}

/** Episodes that were saved in a movie folder, so they are read as movies; they can be moved to the TV show folder. */
function SeriesInMovieFolders({ onMoved }: { onMoved: () => void }) {
  const [list, setList] = useState<{ found: Misfiled[]; targets: string[]; target: string | null } | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  const look = () => {
    setBusy(true);
    setMessage(null);
    api<NonNullable<typeof list>>('/storage/series').then(
      (answer) => {
        setList(answer);
        setChosen(new Set(answer.found.map((m) => m.key)));
        setTarget(answer.target ?? '');
      },
      (e: Error) => setMessage({ text: e.message, failed: true }),
    ).finally(() => setBusy(false));
  };
  const move = () => {
    setBusy(true);
    setAsking(false);
    api<{ results: { title: string; ok: boolean; message?: string }[]; warning: string | null }>('/storage/series', {
      body: { keys: [...chosen], to: target },
    }).then(
      ({ results, warning }) => {
        const failed = results.filter((r) => !r.ok).map((r) => `${r.title}: ${r.message ? t(r.message) : ''}`);
        setMessage({
          text: [t('Moved: {count}', { count: results.filter((r) => r.ok).length }), ...failed, ...(warning ? [t(warning)] : [])].join(' · '),
          failed: failed.length > 0 || Boolean(warning),
        });
        setList(null);
        onMoved();
      },
      (e: Error) => setMessage({ text: e.message, failed: true }),
    ).finally(() => setBusy(false));
  };
  const found = list?.found ?? [];
  const toggle = (key: string) => {
    const next = new Set(chosen);
    if (!next.delete(key)) next.add(key);
    setChosen(next);
  };

  return (
    <section className="panel">
      <h2>{t('Series in movie folders')}</h2>
      <p className="muted">
        {t('Episodes saved in a movie folder are read as movies. Look for them, and move them to your TV show folder. Sonarr is told about the new place.')}
      </p>
      <p>
        <button className="button" disabled={busy} onClick={look}>
          {busy && !list ? t('Looking…') : t('Look for series in movie folders')}
        </button>
      </p>
      {list && !found.length && <p className="muted">{t('No series were found in the movie folders.')}</p>}
      {found.length > 0 && (
        <>
          <ul className="libraries">
            {found.map((m) => (
              <li key={m.key}>
                <label>
                  <input type="checkbox" checked={chosen.has(m.key)} onChange={() => toggle(m.key)} />{' '}
                  <strong>{m.title}</strong>
                </label>
                <small>
                  <code>{m.from}</code> · {t('{count} episodes', { count: m.episodes })} · {size(m.bytes)}
                </small>
              </li>
            ))}
          </ul>
          {list!.targets.length > 0 ? (
            <>
              <label>
                {t('Move to')}
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  {list!.targets.map((path) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {asking ? (
                  <>
                    {t('Move {count} to {folder}?', { count: chosen.size, folder: target })}{' '}
                    <button className="button danger" disabled={busy} onClick={move}>
                      {t('Move')}
                    </button>{' '}
                    <button className="button" onClick={() => setAsking(false)}>
                      {t('Cancel')}
                    </button>
                  </>
                ) : (
                  <button className="button" disabled={busy || !chosen.size || !target} onClick={() => setAsking(true)}>
                    {t('Move to the TV show folder')}
                  </button>
                )}
              </p>
            </>
          ) : (
            <p className="error">{t('Add a TV show folder under Libraries first.')}</p>
          )}
        </>
      )}
      {message && <p className={message.failed ? 'error' : 'muted'} role="status">{message.text}</p>}
    </section>
  );
}

/** Episodes of one show, season or the whole show, picked for deleting. */
interface Pick {
  label: string;
  ids: number[];
  bytes: number;
  /** Files in other languages that go too, by the hidden folder they are in. */
  hidden: { folder: string; count: number; bytes: number }[];
}

/** A checkbox that can be half chosen. */
function Tri({ ids, selected, toggle }: { ids: number[]; selected: ReadonlySet<number>; toggle: (on: boolean) => void }) {
  const count = ids.filter((id) => selected.has(id)).length;
  return (
    <input
      type="checkbox"
      checked={count > 0 && count === ids.length}
      ref={(el) => {
        if (el) el.indeterminate = count > 0 && count < ids.length;
      }}
      onChange={(e) => toggle(e.target.checked)}
    />
  );
}

/** TV shows on the disk: delete a whole show, a season or single episodes. */
function TvStorage({ shows, reload }: { shows: StoredShow[]; reload: () => void }) {
  const [text, setText] = useState('');
  const [order, setOrder] = useState<'size' | 'title'>('size');
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Pick[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  const wanted = text.trim().toLowerCase();
  const list = shows
    .filter((show) => show.title.toLowerCase().includes(wanted))
    .sort((a, b) => (order === 'title' ? a.title.localeCompare(b.title, language()) : b.bytes - a.bytes));
  const allIds = list.flatMap((show) => show.seasons.flatMap((s) => s.episodes.map((e) => e.id)));
  const bytesOf = new Map(shows.flatMap((show) => show.seasons.flatMap((s) => s.episodes.map((e) => [e.id, e.bytes] as const))));
  const total = (ids: number[]) => ids.reduce((sum, id) => sum + (bytesOf.get(id) ?? 0), 0);
  const chosen = [...selected].filter((id) => bytesOf.has(id));

  const set = (ids: number[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };
  const fold = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  };
  const season = (n: number) => (n === 0 ? t('Specials') : t('Season {number}', { number: n }));

  /** What a delete of the chosen episodes is made of, for the confirmation. */
  const describe = (ids: number[]): Pick[] =>
    shows.flatMap((show) =>
      show.seasons.flatMap((s) => {
        const episodes = s.episodes.filter((e) => ids.includes(e.id));
        const mine = episodes.map((e) => e.id);
        const hidden = new Map<string, Pick['hidden'][number]>();
        for (const file of episodes.flatMap((e) => e.files)) {
          if (!file.hidden) continue;
          const entry = hidden.get(file.hidden) ?? { folder: file.hidden, count: 0, bytes: 0 };
          hidden.set(file.hidden, { ...entry, count: entry.count + 1, bytes: entry.bytes + file.bytes });
        }
        return mine.length
          ? [{ label: `${show.title} · ${season(s.season)}`, ids: mine, bytes: total(mine), hidden: [...hidden.values()] }]
          : [];
      }),
    );
  const remove = () => {
    const ids = asking!.flatMap((p) => p.ids);
    setBusy(true);
    api<{ deleted: number; warning: string | null }>('/storage/episodes/delete', { body: { ids } }).then(
      ({ deleted, warning }) => {
        set(ids, false);
        setMessage({
          text: [t('Episodes deleted: {count}', { count: deleted }), ...(warning ? [t(warning)] : [])].join(' · '),
          failed: Boolean(warning),
        });
      },
      (e: Error) => setMessage({ text: e.message, failed: true }),
    ).finally(() => {
      setBusy(false);
      setAsking(null);
      reload();
    });
  };

  return (
    <section className="panel">
      <h2>{t('Downloaded TV shows')}</h2>
      <p className="muted">
        {t('{count} shows, {size}', { count: shows.length, size: size(total(shows.flatMap((s) => s.seasons.flatMap((x) => x.episodes.map((e) => e.id))))) })}.{' '}
        {t('Deleting removes the files from the disk. This cannot be undone.')}
      </p>
      {message && (
        <p className={message.failed ? 'error' : 'success'} role="status">
          {message.text}
        </p>
      )}
      <div className="filters">
        <input type="search" value={text} placeholder={t('Find a show')} aria-label={t('Find a show')} onChange={(e) => setText(e.target.value)} />
        <select value={order} aria-label={t('Sort by')} onChange={(e) => setOrder(e.target.value as typeof order)}>
          <option value="size">{t('Largest first')}</option>
          <option value="title">{t('Title')}</option>
        </select>
      </div>
      <div className="bulk">
        <label>
          <Tri ids={allIds} selected={selected} toggle={(on) => set(allIds, on)} />
          {t('Select all')}
        </label>
        <span className="muted">
          {chosen.length > 0 && t('Selected: {count} ({size})', { count: chosen.length, size: size(total(chosen)) })}
        </span>
        <button type="button" className="button small danger" disabled={!chosen.length} onClick={() => setAsking(describe(chosen))}>
          {t('Delete selected')}
        </button>
      </div>
      <ul className="libraries movies">
        {list.map((show) => {
          const ids = show.seasons.flatMap((s) => s.episodes.map((e) => e.id));
          const shown = open.has(`s${show.id}`);
          return (
            <li key={show.id} className="tree">
              <div className="row">
                <label>
                  <Tri ids={ids} selected={selected} toggle={(on) => set(ids, on)} />
                  <Art src={show.poster} title={show.title} />
                  <span>
                    <strong>{show.year ? `${show.title} (${show.year})` : show.title}</strong>
                    <small>
                      {t('{count} episodes', { count: show.episodes })} · {size(show.bytes)}
                    </small>
                  </span>
                </label>
                <button type="button" className="button small" aria-expanded={shown} onClick={() => fold(`s${show.id}`)}>
                  {shown ? t('Hide') : t('Seasons')}
                </button>
                <button type="button" className="button small" onClick={() => setAsking(describe(ids))}>
                  {t('Delete')}
                </button>
              </div>
              {shown && (
                <ul>
                  {show.seasons.map((s) => {
                    const seasonIds = s.episodes.map((e) => e.id);
                    const key = `${show.id}-${s.season}`;
                    return (
                      <li key={key}>
                        <div className="row">
                          <label>
                            <Tri ids={seasonIds} selected={selected} toggle={(on) => set(seasonIds, on)} />
                            <span>
                              <strong>{season(s.season)}</strong>
                              <small>
                                {t('{count} episodes', { count: s.episodes.length })} · {size(s.bytes)}
                              </small>
                            </span>
                          </label>
                          <button type="button" className="button small" aria-expanded={open.has(key)} onClick={() => fold(key)}>
                            {open.has(key) ? t('Hide') : t('Episodes')}
                          </button>
                          <button type="button" className="button small" onClick={() => setAsking(describe(seasonIds))}>
                            {t('Delete')}
                          </button>
                        </div>
                        {open.has(key) && (
                          <ul>
                            {s.episodes.map((e) => (
                              <li key={e.id} className="row">
                                <label>
                                  <input type="checkbox" checked={selected.has(e.id)} onChange={(ev) => set([e.id], ev.target.checked)} />
                                  <span>
                                    <strong>
                                      {`${s.season}x${String(e.episode).padStart(2, '0')}`}
                                      {e.title ? ` · ${e.title}` : ''}
                                    </strong>
                                    <small>{size(e.bytes)}</small>
                                  </span>
                                </label>
                                <button type="button" className="button small" onClick={() => setAsking(describe([e.id]))}>
                                  {t('Delete')}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {list.length === 0 && <p className="muted">{t('No TV shows found.')}</p>}

      {asking && (
        <Modal title={t('Delete episodes')} close={() => !busy && setAsking(null)}>
          <div className="confirm-delete">
            <p>
              {t('These will be deleted from the disk ({size}). This cannot be undone.', {
                size: size(asking.reduce((sum, p) => sum + p.bytes, 0)),
              })}
            </p>
            <ul>
              {asking.map((p) => (
                <li key={p.label}>
                  <strong>{p.label}</strong>
                  <small>
                    {t('{count} episodes', { count: p.ids.length })} · {size(p.bytes)}
                  </small>
                  {p.hidden.map((h) => (
                    <small key={h.folder}>
                      {t('Hidden folder')}: <code>{h.folder}</code> · {t('{count} files', { count: h.count })} · {size(h.bytes)}
                    </small>
                  ))}
                </li>
              ))}
            </ul>
            <div className="actions">
              <button type="button" className="button danger" disabled={busy} onClick={remove}>
                {busy ? t('Deleting…') : t('Delete permanently')}
              </button>
              <button type="button" className="button" disabled={busy} onClick={() => setAsking(null)}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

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

  const going = ({ plan, keep }: Doomed) => plan!.versions.filter((file) => !keep?.includes(file.version));
  const ready = doomed?.filter((entry) => entry.plan?.writable && going(entry).length > 0) ?? [];
  // Subtitles and artwork are only counted when the whole movie goes.
  const freed = (entry: Doomed) =>
    entry.keep?.length ? going(entry).reduce((sum, file) => sum + file.bytes, 0) : entry.plan!.bytes;
  const keepFile = (movie: Movie, version: number, keep: boolean) =>
    setDoomed((now) =>
      now?.map((entry) =>
        entry.movie.id === movie.id
          ? { ...entry, keep: [...(entry.keep ?? []).filter((v) => v !== version), ...(keep ? [version] : [])] }
          : entry,
      ) ?? null,
    );
  const checking = doomed?.some((entry) => !entry.plan && !entry.problem) ?? false;

  const remove = async () => {
    const failures: string[] = [];
    const warnings = new Set<string>();
    const gone: number[] = [];
    let partly = 0;
    for (const [index, entry] of ready.entries()) {
      const { movie } = entry;
      const some = entry.keep?.length ? `?files=${going(entry).map((file) => file.version).join(',')}` : '';
      setDone(index);
      try {
        const { warning } = await api<{ warning: string | null }>(`/storage/movies/${movie.id}${some}`, { method: 'DELETE' });
        gone.push(movie.id);
        if (some) partly += 1;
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
      text: [
        ...(gone.length > partly || !partly ? [t('Movies deleted: {count}', { count: gone.length - partly })] : []),
        ...(partly ? [t('Movies that lost a language: {count}', { count: partly })] : []),
        ...problems,
      ].join(' · '),
      failed: problems.length > 0,
    });
    reload();
  };

  return (
    <>
      <SeriesInMovieFolders onMoved={reload} />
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
                    {size(movie.bytes ?? 0)}
                    {movie.files.length === 0 && (
                      <>
                        {' '}
                        · <code>{place(movie.path)}</code>
                      </>
                    )}
                  </small>
                  {movie.files.map((file) => (
                    <small key={file.version}>
                      {spokenIn(file)} · {size(file.bytes)} · <code>{place(file.path)}</code>
                    </small>
                  ))}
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

      <TvStorage shows={data.shows} reload={reload} />

      {doomed && (
        <Modal title={t('Delete movies')} close={() => done === null && setDoomed(null)}>
          <div className="confirm-delete">
            {checking ? (
              <Spinner />
            ) : (
              <>
                <p>
                  {t('These will be deleted from the disk ({size}). This cannot be undone.', {
                    size: size(ready.reduce((sum, entry) => sum + freed(entry), 0)),
                  })}
                </p>
                <ul>
                  {doomed.map(({ movie, plan, problem, keep }) => (
                    <li key={movie.id}>
                      <strong>{named(movie)}</strong>
                      {plan && plan.versions.length > 1 && (
                        <>
                          <small>{t('This movie is here in several files. Untick the ones to keep.')}</small>
                          {plan.versions.map((file) => (
                            <label key={file.version} className="version">
                              <input
                                type="checkbox"
                                disabled={done !== null}
                                checked={!keep?.includes(file.version)}
                                onChange={(e) => keepFile(movie, file.version, !e.target.checked)}
                              />
                              <span>
                                {spokenIn(file)} · {size(file.bytes)}
                                <small>
                                  {file.hidden ? <Hidden file={file} /> : <code>{place(file.path)}</code>}
                                </small>
                              </span>
                            </label>
                          ))}
                        </>
                      )}
                      {plan && !keep?.length && (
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
  move: () => t('Moved to the TV show folder'),
};

export function ActivitySettings() {
  const { data, error, reload } = useApi<ActivityReport>('/activity');
  const [person, setPerson] = useState('');
  const requests = useRequesting().any;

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
