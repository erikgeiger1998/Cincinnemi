import { useEffect, useState } from 'react';
import {
  api, type Folders, type LibraryInfo, type ScanInfo, type ServerSettings, type SubtitleAccount, type Unmatched,
  type User,
} from './api.ts';
import { ActivitySettings, StorageSettings } from './admin.tsx';
import { Avatar, AVATAR_COUNT, AvatarPicker } from './avatars.tsx';
import { Icon, Link, Notice, Spinner } from './components.tsx';
import { LANGUAGES, languageName } from './format.ts';
import { navigate, useApi } from './hooks.ts';
import { INTERFACE_LANGUAGES, t } from './i18n.ts';
import { MatchForm } from './match.tsx';
import { inStoreApp } from './store.ts';
import { captionStyle, COLORS, HEIGHTS, SIZES } from './subtitleLook.ts';
import { onTelevision } from './tv.ts';
import { ConfirmButton, Field, Form } from './ui.tsx';

// ---- Your profile ----

function ProfileSettings({ user, onChange }: { user: User; onChange: () => void }) {
  const [avatar, setAvatar] = useState(user.avatar);
  const language = (name: string, label: string, none: string, value: string) => (
    <label>
      {label}
      <select name={name} defaultValue={value}>
        <option value="">{none}</option>
        {LANGUAGES.map((code) => (
          <option key={code} value={code}>
            {languageName(code)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <section className="panel">
        <h2>{t('Profile')}</h2>
        <p className="muted">{t('The server’s administrator can see what you watch, search for and request here.')}</p>
        <Form
          label={t('Save profile')}
          done={t('Profile saved.')}
          submit={async ({ name, appLanguage }) => {
            await api('/me', { method: 'PATCH', body: { name, avatar, preferences: { appLanguage } } });
            onChange();
          }}
        >
          <Field label={t('Profile name')} name="name" defaultValue={user.name} maxLength={32} autoCapitalize="words" />
          <label>
            {t('App language')}
            <select name="appLanguage" defaultValue={user.preferences.appLanguage}>
              <option value="">{t('Server default')}</option>
              {INTERFACE_LANGUAGES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
            <small>{t('Titles and descriptions follow this language when TMDB knows them.')}</small>
          </label>
          <AvatarPicker value={avatar} onChange={setAvatar} />
        </Form>
      </section>
      <section className="panel">
        <h2>{t('Playback')}</h2>
        <p className="muted">{t('These follow you to every device.')}</p>
        <Form
          label={t('Save playback choices')}
          done={t('Saved.')}
          submit={async (values) => {
            await api('/me', {
              method: 'PATCH',
              body: {
                preferences: {
                  audioLanguage: values.audioLanguage,
                  subtitleLanguage: values.subtitleLanguage,
                  autoplayNext: values.autoplayNext === 'on',
                  autoplayPreviews: values.autoplayPreviews === 'on',
                },
              },
            });
            onChange();
          }}
        >
          {language('audioLanguage', t('Preferred audio'), t('The file’s default'), user.preferences.audioLanguage)}
          {language('subtitleLanguage', t('Subtitles'), t('Off'), user.preferences.subtitleLanguage)}
          <label className="check">
            <input type="checkbox" name="autoplayNext" defaultChecked={user.preferences.autoplayNext} />{' '}
            {t('Play the next episode automatically')}
          </label>
          <label className="check">
            <input type="checkbox" name="autoplayPreviews" defaultChecked={user.preferences.autoplayPreviews} />{' '}
            {t('Play previews automatically')}
          </label>
        </Form>
      </section>
      <SubtitleAppearance user={user} onChange={onChange} />
      <SubtitleDownloads user={user} onChange={onChange} />
      <section className="panel">
        <h2>{t('Password')}</h2>
        <p className="muted">
          {t('Signed in as')} <strong>{user.username}</strong>. {t('Changing it signs this account out on other devices.')}
        </p>
        <Form
          label={t('Change password')}
          done={t('Password changed.')}
          clear
          submit={(values) => api('/password', { body: values })}
        >
          <Field label={t('Current password')} name="current" type="password" autoComplete="current-password" />
          <Field label={t('New password')} name="next" type="password" autoComplete="new-password" minLength={10} />
        </Form>
      </section>
    </>
  );
}

/** The names of each choice, so that the translation test can see them. */
const LOOK_NAMES: Record<string, () => string> = {
  small: () => t('Small'), medium: () => t('Medium'), large: () => t('Large'), huge: () => t('Huge'),
  low: () => t('Low'), normal: () => t('Normal'), high: () => t('High'), highest: () => t('Highest'),
  white: () => t('White'), yellow: () => t('Yellow'), cyan: () => t('Cyan'), green: () => t('Green'),
};

function SubtitleAppearance({ user, onChange }: { user: User; onChange: () => void }) {
  const [look, setLook] = useState({
    size: user.preferences.subtitleSize,
    height: user.preferences.subtitleHeight,
    color: user.preferences.subtitleColor,
  });
  const choose = (name: keyof typeof look, label: string, options: Record<string, unknown>) => (
    <label>
      {label}
      <select value={look[name]} onChange={(e) => setLook({ ...look, [name]: e.target.value })}>
        {Object.keys(options).map((key) => (
          <option key={key} value={key}>
            {LOOK_NAMES[key]!()}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="panel">
      <h2>{t('Subtitle appearance')}</h2>
      <p className="muted">{t('Choose how subtitles look in the player. This follows you to every device.')}</p>
      <div className="caption-preview" aria-hidden="true">
        <div className="captions" style={captionStyle(look)}>
          <span className="caption-text">{t('Subtitles will look like this.')}</span>
        </div>
      </div>
      <Form
        label={t('Save subtitle appearance')}
        done={t('Saved.')}
        submit={async () => {
          await api('/me', {
            method: 'PATCH',
            body: { preferences: { subtitleSize: look.size, subtitleHeight: look.height, subtitleColor: look.color } },
          });
          onChange();
        }}
      >
        {choose('size', t('Size'), SIZES)}
        {choose('height', t('Height'), HEIGHTS)}
        {choose('color', t('Color'), COLORS)}
      </Form>
    </section>
  );
}

function SubtitleDownloads({ user, onChange }: { user: User; onChange: () => void }) {
  const { data, error, reload } = useApi<SubtitleAccount>('/subtitle-account');
  const [languages, setLanguages] = useState(user.preferences.downloadLanguages);
  const [problem, setProblem] = useState('');
  if (!data) return error ? <p className="error">{error}</p> : null;
  const { account } = data;
  return (
    <section className="panel">
      <h2>{t('Subtitle downloads')}</h2>
      {!data.available ? (
        <p className="muted">
          {t('Not set up on this server yet. It needs an OpenSubtitles application key, as the README explains.')}
        </p>
      ) : (
        <>
          <p className="muted">
            {t('When a title lacks your languages, they are fetched as you start watching. Downloads count against your own OpenSubtitles account and are visible only to you.')}
          </p>
          <Form
            label={t('Save languages')}
            done={t('Saved.')}
            submit={async () => {
              await api('/me', { method: 'PATCH', body: { preferences: { downloadLanguages: languages } } });
              onChange();
            }}
          >
            <fieldset className="chips">
              <legend>{t('Languages to fetch (up to 5)')}</legend>
              {LANGUAGES.map((code) => (
                <label key={code}>
                  <input
                    type="checkbox"
                    checked={languages.includes(code)}
                    disabled={!languages.includes(code) && languages.length >= 5}
                    onChange={(e) =>
                      setLanguages(e.target.checked ? [...languages, code] : languages.filter((l) => l !== code))
                    }
                  />
                  {languageName(code)}
                </label>
              ))}
            </fieldset>
          </Form>
          <h3>{t('OpenSubtitles account')}</h3>
          {account?.valid ? (
            <>
              <p>
                {t('Signed in as')} <strong>{account.username}</strong>
                {account.remaining !== null && ` · ${t('downloads left today: {n}', { n: account.remaining })}`}
              </p>
              <button
                className="button small"
                onClick={() =>
                  api('/subtitle-account', { method: 'DELETE' }).then(reload, (e: Error) => setProblem(e.message))
                }
              >
                {t('Disconnect')}
              </button>
              {problem && <p className="error">{problem}</p>}
            </>
          ) : (
            <>
              {account && <p className="error">{t('The saved password no longer works. Sign in again.')}</p>}
              <Form
                label={t('Connect account')}
                submit={async (values) => {
                  await api('/subtitle-account', { body: values });
                  reload();
                }}
              >
                <Field label={t('OpenSubtitles username')} name="username" autoComplete="off" />
                <Field label={t('OpenSubtitles password')} name="password" type="password" autoComplete="off" />
              </Form>
            </>
          )}
        </>
      )}
      <p className="muted">
        Subtitles provided by{' '}
        <a className="hint" href="https://opensubtitles.com" target="_blank" rel="noreferrer">
          OpenSubtitles.com
        </a>
      </p>
    </section>
  );
}

// ---- People ----

function PersonEditor({
  person,
  me,
  suggested,
  close,
}: {
  person: User | null;
  me: User;
  suggested: number;
  close: (changed: boolean) => void;
}) {
  const [avatar, setAvatar] = useState(person?.avatar ?? suggested);
  const [problem, setProblem] = useState('');
  const self = person?.id === me.id;
  return (
    <section className="panel">
      <div className="panel-head">
        <Avatar id={avatar} />
        <h2>{person ? t('Edit {name}', { name: person.name }) : t('New profile')}</h2>
        <button className="button small" onClick={() => close(false)}>
          {t('Cancel')}
        </button>
      </div>
      <Form
        label={t(person ? 'Save changes' : 'Create profile')}
        submit={async (values) => {
          const body = {
            name: values.name,
            avatar,
            // Disabled fields are not submitted, so leave your own role alone.
            isAdmin: self ? undefined : values.isAdmin === 'on',
            password: values.password,
          };
          if (person) await api(`/users/${person.id}`, { method: 'PATCH', body });
          else await api('/users', { body: { ...body, username: values.username } });
          close(true);
        }}
      >
        <Field label={t('Profile name')} name="name" defaultValue={person?.name} maxLength={32} autoCapitalize="words" />
        {!person && (
          <Field
            label={t('Username')}
            name="username"
            autoComplete="off"
            hint={t('Used to sign in. Letters, numbers, . _ -')}
          />
        )}
        {!self && (
          <Field
            label={t(person ? 'New password' : 'Password')}
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required={!person}
            hint={t(person ? 'Leave empty to keep the current one.' : 'At least 10 characters.')}
          />
        )}
        <AvatarPicker value={avatar} onChange={setAvatar} />
        <label className="check">
          <input type="checkbox" name="isAdmin" defaultChecked={person?.isAdmin} disabled={self} />{' '}
          {t('Administrator: can manage people, libraries and the server')}
        </label>
      </Form>
      {person && !self && (
        <div className="danger-zone">
          <ConfirmButton
            label={t('Delete profile')}
            confirm={t('Delete profile and its watch history?')}
            onConfirm={() =>
              api(`/users/${person.id}`, { method: 'DELETE' }).then(
                () => close(true),
                (e: Error) => setProblem(e.message),
              )
            }
          />
          {problem && <p className="error">{problem}</p>}
        </div>
      )}
    </section>
  );
}

function PeopleSettings({ me, onChange }: { me: User; onChange: () => void }) {
  const { data, error, reload } = useApi<User[]>('/users');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  if (!data) return error ? <p className="error">{error}</p> : <Spinner />;
  if (editing) {
    return (
      <PersonEditor
        key={editing === 'new' ? 'new' : editing.id}
        person={editing === 'new' ? null : editing}
        me={me}
        suggested={data.length % AVATAR_COUNT}
        close={(changed) => {
          setEditing(null);
          if (changed) {
            reload();
            onChange();
          }
        }}
      />
    );
  }
  return (
    <section className="panel">
      <h2>{t('People')}</h2>
      <p className="muted">{t('Everyone gets their own watch history and resume points.')}</p>
      <ul className="people">
        {data.map((person) => (
          <li key={person.id}>
            <button className="person" onClick={() => setEditing(person)}>
              <span className="face">
                <Avatar id={person.avatar} />
                <span className="overlay hover">
                  <Icon name="edit" />
                </span>
              </span>
              <span>{person.name}</span>
              <small>
                {person.username}
                {person.isAdmin && ` · ${t('Administrator')}`}
              </small>
            </button>
          </li>
        ))}
        <li>
          <button className="person" onClick={() => setEditing('new')}>
            <span className="face add">
              <Icon name="plus" />
            </span>
            <span>{t('Add profile')}</span>
          </button>
        </li>
      </ul>
    </section>
  );
}

// ---- Libraries ----

function FolderPicker({ onAdded, close }: { onAdded: () => void; close: () => void }) {
  const [path, setPath] = useState('');
  const [typed, setTyped] = useState('');
  const [kind, setKind] = useState('movies');
  const [problem, setProblem] = useState('');
  const { data, error } = useApi<Folders>(path ? `/folders?path=${encodeURIComponent(path)}` : '/folders');
  const chosen = typed.trim() || data?.path || '';

  const open = (next: string) => {
    setTyped('');
    setProblem('');
    setPath(next);
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{t('Add a library')}</h2>
        <button className="button small" onClick={close}>
          {t('Cancel')}
        </button>
      </div>
      <label className="stack">
        {t('What is in the folder?')}
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="movies">{t('Movies')}</option>
          <option value="shows">{t('TV shows')}</option>
        </select>
      </label>
      <div className="browser">
        <div className="where">
          {path && (
            <button className="button small" onClick={() => open(data?.parent ?? '')}>
              <Icon name="back" /> {t('Up')}
            </button>
          )}
          <code>{data?.path ?? t('Choose a starting folder')}</code>
        </div>
        {error ? (
          <p className="error">{error}</p>
        ) : !data ? (
          <p className="muted">{t('Loading…')}</p>
        ) : data.folders.length ? (
          <ul>
            {data.folders.map((folder) => (
              <li key={folder.path}>
                <button onClick={() => open(folder.path)}>
                  <Icon name="folder" /> {folder.name}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t('No folders inside this one.')}</p>
        )}
      </div>
      <label className="stack">
        {t('Or type the full path')}
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="/mnt/media/Movies" spellCheck={false} />
      </label>
      {problem && <p className="error">{problem}</p>}
      <button
        className="button primary"
        disabled={!chosen}
        onClick={() => api('/libraries', { body: { kind, path: chosen } }).then(onAdded, (e: Error) => setProblem(e.message))}
      >
        {chosen ? t('Add {path}', { path: chosen }) : t('Open a folder first')}
      </button>
    </section>
  );
}

function UnmatchedTitles({ scanning }: { scanning: boolean }) {
  const { data, reload } = useApi<Unmatched[]>('/unmatched');
  useEffect(() => {
    if (!scanning) reload();
  }, [scanning, reload]);
  if (!data?.length) return null;
  return (
    <section className="panel">
      <h2>{t('Titles without a cover or description')}</h2>
      <p className="muted">{t('These were not found automatically. Paste each one’s IMDb ID to fetch its details.')}</p>
      <ul className="libraries">
        {data.map((item) => (
          <li key={item.id}>
            <details>
              <summary>
                <strong>{item.title}</strong> {item.year} · {t(item.kind === 'movie' ? 'Movie' : 'TV show')}
              </summary>
              <MatchForm id={item.id} title={item.title} onDone={reload} />
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LibrarySettings() {
  const libraries = useApi<LibraryInfo[]>('/libraries');
  const scan = useApi<ScanInfo>('/scan');
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState('');
  const running = scan.data?.running;
  const { reload: reloadScan } = scan;
  const { reload: reloadLibraries } = libraries;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      reloadScan();
      reloadLibraries();
    }, 1500);
    return () => clearInterval(timer);
  }, [running, reloadScan, reloadLibraries]);

  const refreshAll = () => {
    reloadScan();
    reloadLibraries();
  };
  const run = (request: Promise<unknown>) => {
    setProblem('');
    request.then(refreshAll, (e: Error) => setProblem(e.message));
  };
  const start = (libraryId?: number, refresh = false) => run(api('/scan', { body: { libraryId, refresh } }));

  if (adding) {
    return (
      <FolderPicker
        close={() => setAdding(false)}
        onAdded={() => {
          setAdding(false);
          refreshAll();
        }}
      />
    );
  }
  if (!libraries.data) return libraries.error ? <p className="error">{libraries.error}</p> : <Spinner />;
  const counts = scan.data?.counts;
  return (
    <>
      <section className="panel">
        <h2>{t('Libraries')}</h2>
        {counts && (
          <p>
            {t('Movies: {n}', { n: counts.movies })} · {t('TV shows: {n}', { n: counts.shows })} ·{' '}
            {t('Episodes: {n}', { n: counts.episodes })}
          </p>
        )}
        <ul className="libraries">
          {libraries.data.map((library) => (
            <li key={library.id}>
              <div>
                <span className="chip">{t(library.kind === 'movies' ? 'Movies' : 'TV shows')}</span>
                <code>{library.path}</code>
                <small>
                  {library.kind === 'movies'
                    ? t('Movies: {n}', { n: library.movies })
                    : `${t('TV shows: {n}', { n: library.shows })} · ${t('Episodes: {n}', { n: library.episodes })}`}
                </small>
                {!library.available && <small className="error">{t('This folder cannot be reached right now.')}</small>}
              </div>
              <div className="actions">
                <button className="button small" disabled={running} onClick={() => start(library.id)}>
                  {t('Scan')}
                </button>
                <button
                  className="button small"
                  disabled={running}
                  title={t('Read descriptions again and look titles up on TMDB')}
                  onClick={() => start(library.id, true)}
                >
                  {t('Refresh info')}
                </button>
                <ConfirmButton
                  label={t('Remove')}
                  confirm={t('Remove, with its watch history? Files stay.')}
                  onConfirm={() => run(api(`/libraries/${library.id}`, { method: 'DELETE' }))}
                />
              </div>
            </li>
          ))}
        </ul>
        {!libraries.data.length && <p className="muted">{t('No libraries yet. Add the folder that holds your videos.')}</p>}
        <div className="actions">
          <button className="button primary" onClick={() => setAdding(true)}>
            <Icon name="plus" /> {t('Add library')}
          </button>
          <button className="button" disabled={running || !libraries.data.length} onClick={() => start()}>
            {running
              ? t('Scanning… {done} of {total}', { done: scan.data!.processed, total: scan.data!.total })
              : t('Scan all')}
          </button>
        </div>
        {problem && <p className="error">{problem}</p>}
        {scan.data && !running && scan.data.finishedAt && (
          <p className="muted">
            {t('Last scan finished {time}.', { time: new Date(scan.data.finishedAt).toLocaleString() })}
          </p>
        )}
        {scan.data && scan.data.problems.length > 0 && (
          <details>
            <summary>{t('Problems in the last scan: {n}', { n: scan.data.problems.length })}</summary>
            <ul>
              {scan.data.problems.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <UnmatchedTitles scanning={Boolean(running)} />
    </>
  );
}

// ---- Server ----

const ENCODINGS = [
  ['windows-1250', 'Central European (Hungarian, Romanian, Polish, Czech)'],
  ['windows-1252', 'Western European'],
  ['iso-8859-2', 'Central European (ISO)'],
  ['windows-1251', 'Cyrillic'],
  ['utf-8', 'UTF-8 only'],
];

/** What Radarr downloads, chosen from what Radarr itself offers. */
function RadarrChoices({ data }: { data: ServerSettings }) {
  const { data: options, error } = useApi<{
    version: string;
    profiles: { id: number; name: string }[];
    folders: { path: string }[];
  }>('/radarr/options');
  if (error) return <p className="error">{error}</p>;
  if (!options) return <Spinner />;
  return (
    <>
      <label>
        {t('Quality and language profile')}
        <select name="radarrProfileId" defaultValue={String(data.radarrProfileId)}>
          <option value="0">{t('First profile in Radarr')}</option>
          {options.profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
        <small>{t('The format (such as 1080p or 4K) and the language are set by the profile. Edit profiles in Radarr.')}</small>
      </label>
      <fieldset className="radarr-languages">
        <legend>{t('Languages people can choose')}</legend>
        <small>
          {t('Pick the Radarr profile that fetches each language (set up with custom formats in Radarr). Languages left empty are not offered.')}
        </small>
        {LANGUAGES.map((code) => (
          <label key={code}>
            {languageName(code)}
            <select name={`radarrLang-${code}`} defaultValue={String(data.radarrLanguages[code] ?? 0)}>
              <option value="0">{t('Not offered')}</option>
              {options.profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </fieldset>
      <Field
        label={t('Largest movie file (GB)')}
        name="radarrMaxGb"
        type="number"
        min={0}
        max={500}
        required={false}
        defaultValue={String(data.radarrMaxGb)}
        hint={t('Radarr will skip larger releases and prefer files near this size, so a 20 GB copy wins over a 70 GB one. 0 keeps Radarr’s own limits. This changes the size limits in Radarr for every quality.')}
      />
      <label>
        {t('Save movies in')}
        <select name="radarrRootFolder" defaultValue={data.radarrRootFolder}>
          <option value="">{t('First folder in Radarr')}</option>
          {options.folders.map((folder) => (
            <option key={folder.path} value={folder.path}>
              {folder.path}
            </option>
          ))}
        </select>
        <small>{t('Must be inside one of your movie libraries here.')}</small>
      </label>
      <label>
        {t('Start looking when a movie is')}
        <select name="radarrAvailability" defaultValue={data.radarrAvailability}>
          <option value="announced">{t('Announced')}</option>
          <option value="inCinemas">{t('In cinemas')}</option>
          <option value="released">{t('Released on disc or online')}</option>
        </select>
      </label>
    </>
  );
}

/** What Sonarr downloads, chosen from what Sonarr itself offers. */
function SonarrChoices({ data }: { data: ServerSettings }) {
  const { data: options, error } = useApi<{
    version: string;
    profiles: { id: number; name: string }[];
    folders: { path: string }[];
  }>('/sonarr/options');
  if (error) return <p className="error">{error}</p>;
  if (!options) return <Spinner />;
  const profiles = options.profiles.map((profile) => (
    <option key={profile.id} value={profile.id}>
      {profile.name}
    </option>
  ));
  return (
    <>
      <label>
        {t('Quality and language profile for series')}
        <select name="sonarrProfileId" defaultValue={String(data.sonarrProfileId)}>
          <option value="0">{t('First profile in Sonarr')}</option>
          {profiles}
        </select>
        <small>{t('The format (such as 1080p or 4K) and the language are set by the profile. Edit profiles in Sonarr.')}</small>
      </label>
      <fieldset className="radarr-languages">
        <legend>{t('Languages people can choose for series')}</legend>
        <small>
          {t('Pick the Sonarr profile that fetches each language (set up with custom formats in Sonarr). Languages left empty are not offered.')}
        </small>
        {LANGUAGES.map((code) => (
          <label key={code}>
            {languageName(code)}
            <select name={`sonarrLang-${code}`} defaultValue={String(data.sonarrLanguages[code] ?? 0)}>
              <option value="0">{t('Not offered')}</option>
              {profiles}
            </select>
          </label>
        ))}
      </fieldset>
      <label>
        {t('Save series in')}
        <select name="sonarrRootFolder" defaultValue={data.sonarrRootFolder}>
          <option value="">{t('First folder in Sonarr')}</option>
          {options.folders.map((folder) => (
            <option key={folder.path} value={folder.path}>
              {folder.path}
            </option>
          ))}
        </select>
        <small>{t('Must be inside one of your TV show libraries here.')}</small>
      </label>
    </>
  );
}

function ServerForm({ data, onChange }: { data: ServerSettings; onChange: () => void }) {
  const [problem, setProblem] = useState('');
  const encodings = ENCODINGS.some(([value]) => value === data.subtitleEncoding)
    ? ENCODINGS
    : [...ENCODINGS, [data.subtitleEncoding, data.subtitleEncoding]];
  const number = (name: keyof ServerSettings, label: string, hint: string, min: number, max: number) => (
    <Field label={t(label)} hint={t(hint)} name={name} type="number" min={min} max={max} defaultValue={String(data[name])} />
  );
  return (
    <section className="panel">
      <h2>{t('Server')}</h2>
      <Form
        label={t('Save server settings')}
        done={t('Saved.')}
        submit={async (values) => {
          await api('/settings', {
            method: 'PATCH',
            body: {
              tmdbKey: values.tmdbKey?.trim() || undefined,
              opensubtitlesKey: values.opensubtitlesKey?.trim() || undefined,
              ...(inStoreApp()
                ? {}
                : {
                  radarrUrl: values.radarrUrl?.trim() ?? '',
                  radarrKey: values.radarrKey?.trim() || undefined,
                  ...(data.radarrKeySet || values.radarrKey?.trim()
                    ? {
                        radarrProfileId: Number(values.radarrProfileId || 0),
                        radarrRootFolder: values.radarrRootFolder ?? '',
                        radarrAvailability: values.radarrAvailability,
                        radarrMaxGb: Number(values.radarrMaxGb || 0),
                        radarrLanguages: Object.fromEntries(
                          LANGUAGES.filter((code) => Number(values[`radarrLang-${code}`])).map((code) => [
                            code,
                            Number(values[`radarrLang-${code}`]),
                          ]),
                        ),
                      }
                    : {}),
                  sonarrUrl: values.sonarrUrl?.trim() ?? '',
                  sonarrKey: values.sonarrKey?.trim() || undefined,
                  // The choices are only on the page once Sonarr has been saved.
                  ...(values.sonarrProfileId !== undefined
                    ? {
                        sonarrProfileId: Number(values.sonarrProfileId),
                        sonarrRootFolder: values.sonarrRootFolder ?? '',
                        sonarrLanguages: Object.fromEntries(
                          LANGUAGES.filter((code) => Number(values[`sonarrLang-${code}`])).map((code) => [
                            code,
                            Number(values[`sonarrLang-${code}`]),
                          ]),
                        ),
                      }
                    : {}),
                  }),
              tmdbLanguage: values.tmdbLanguage?.trim(),
              subtitleEncoding: values.subtitleEncoding,
              maxTranscodes: Number(values.maxTranscodes),
              maxStreams: Number(values.maxStreams),
              scanIntervalMinutes: Number(values.scanIntervalMinutes),
              hwaccel: values.hwaccel,
              allowDownloads: values.allowDownloads === 'on',
              previews: values.previews === 'on',
            },
          });
          onChange();
        }}
      >
        <Field
          key={String(data.tmdbKeySet)}
          label={t('TMDB API key')}
          name="tmdbKey"
          type="password"
          autoComplete="off"
          required={false}
          placeholder={t(data.tmdbKeySet ? 'A key is saved' : 'No key saved')}
          hint={t('For posters and descriptions, from themoviedb.org. Leave empty to keep the saved key.')}
        />
        <Field
          key={`subtitles-${data.opensubtitlesKeySet}`}
          label={t('OpenSubtitles API key')}
          name="opensubtitlesKey"
          type="password"
          autoComplete="off"
          required={false}
          placeholder={t(data.opensubtitlesKeySet ? 'A key is saved' : 'No key saved')}
          hint={t('For downloading subtitles, from opensubtitles.com. Leave empty to keep the saved key.')}
        />
        {!inStoreApp() && (
          <>
            <Field
              label={t('Radarr address')}
              name="radarrUrl"
              type="url"
              required={false}
              defaultValue={data.radarrUrl}
              placeholder="http://localhost:7878"
              hint={t('Lets people request movies from the search bar. Leave empty to turn it off.')}
            />
            <Field
              key={`radarr-${data.radarrKeySet}`}
              label={t('Radarr API key')}
              name="radarrKey"
              type="password"
              autoComplete="off"
              required={false}
              placeholder={t(data.radarrKeySet ? 'A key is saved' : 'No key saved')}
              hint={t('From Radarr under Settings, General. Leave empty to keep the saved key. Radarr must save movies into one of your movie libraries.')}
            />
            {data.radarrKeySet && data.radarrUrl && <RadarrChoices data={data} />}
            <Field
              label={t('Sonarr address')}
              name="sonarrUrl"
              type="url"
              required={false}
              defaultValue={data.sonarrUrl}
              placeholder="http://localhost:8989"
              hint={t('Lets people request series from the search bar. Leave empty to turn it off.')}
            />
            <Field
              key={`sonarr-${data.sonarrKeySet}`}
              label={t('Sonarr API key')}
              name="sonarrKey"
              type="password"
              autoComplete="off"
              required={false}
              placeholder={t(data.sonarrKeySet ? 'A key is saved' : 'No key saved')}
              hint={t('From Sonarr under Settings, General. Leave empty to keep the saved key. Sonarr must save series into one of your TV show libraries.')}
            />
            {data.sonarrKeySet && data.sonarrUrl && <SonarrChoices data={data} />}
          </>
        )}
        <Field
          label={t('Description language')}
          name="tmdbLanguage"
          defaultValue={data.tmdbLanguage}
          pattern="[a-z]{2}(-[A-Z]{2})?"
          hint={t('Like en-US, hu-HU or ro-RO. Changing it fetches descriptions again.')}
        />
        <label>
          {t('Encoding of older subtitle files')}
          <select name="subtitleEncoding" defaultValue={data.subtitleEncoding}>
            {encodings.map(([value, label]) => (
              <option key={value} value={value}>
                {t(label!)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Graphics card acceleration')}
          <select name="hwaccel" defaultValue={data.hwaccel}>
            <option value="auto">{t('Automatic')}</option>
            <option value="off">{t('Off')}</option>
          </select>
          <small className={data.hardware.available ? 'success' : ''}>
            {data.hardware.available ? t('In use.') : t('Not in use.')} {data.hardware.message}
          </small>
        </label>
        <label className="check">
          <input type="checkbox" name="allowDownloads" defaultChecked={data.allowDownloads} />{' '}
          {t('Let people download videos for offline watching')}
        </label>
        <label className="check">
          <input type="checkbox" name="previews" defaultChecked={data.previews} />{' '}
          {t('Prepare previews that play on the home page')}
        </label>
        {number('maxTranscodes', 'Videos converted at once', 'Heavy on the processor.', 1, 32)}
        {number('maxStreams', 'Converted streams at once', 'Includes light sound-only conversion. Direct playback is unlimited.', 1, 100)}
        {number('scanIntervalMinutes', 'Minutes between automatic scans', '0 turns automatic scans off.', 0, 10080)}
      </Form>
      {(data.tmdbKeySet || data.opensubtitlesKeySet) && (
        <div className="danger-zone">
          {data.tmdbKeySet && (
            <ConfirmButton
              label={t('Remove TMDB key')}
              confirm={t('Remove the key?')}
              onConfirm={() =>
                api('/settings', { method: 'PATCH', body: { tmdbKey: '' } }).then(onChange, (e: Error) =>
                  setProblem(e.message),
                )
              }
            />
          )}
          {data.opensubtitlesKeySet && (
            <ConfirmButton
              label={t('Remove OpenSubtitles key')}
              confirm={t('Remove the key?')}
              onConfirm={() =>
                api('/settings', { method: 'PATCH', body: { opensubtitlesKey: '' } }).then(onChange, (e: Error) =>
                  setProblem(e.message),
                )
              }
            />
          )}
          {problem && <p className="error">{problem}</p>}
        </div>
      )}
    </section>
  );
}

function ServerPage({ onChange }: { onChange: () => void }) {
  const { data, error, reload } = useApi<ServerSettings>('/settings');
  if (!data) return error ? <p className="error">{error}</p> : <Spinner />;
  return (
    <ServerForm
      data={data}
      onChange={() => {
        reload();
        onChange();
      }}
    />
  );
}

/** Ends this profile's turn, or signs it out, and goes back to the start. */
const leave = (path: string, onChange: () => void) =>
  api(path, { method: 'POST' }).finally(() => {
    navigate('/', true);
    onChange();
  });

export function SettingsPage({ user, section, onChange }: { user: User; section: string; onChange: () => void }) {
  const tabs = [
    ['profile', 'My profile'],
    ...(user.isAdmin
      ? [
          ['people', 'People'],
          ['libraries', 'Libraries'],
          ['storage', 'Storage'],
          ['activity', 'Activity'],
          ['server', 'Server'],
        ]
      : []),
  ];
  const known = tabs.some(([id]) => id === section);
  useEffect(() => {
    if (!section) navigate('/settings/profile', true);
  }, [section]);
  return (
    <main className="page settings">
      <div className="page-head">
        <h1>{t('Settings')}</h1>
      </div>
      {onTelevision() && (
        // The television's menu has no drop-down, so leaving is done from here.
        <div className="actions tv-leave">
          <button className="button" onClick={() => leave('/profiles/leave', onChange)}>
            {t('Switch or add profile')}
          </button>
          <button className="button" onClick={() => leave('/logout', onChange)}>
            {t('Sign out')}
          </button>
        </div>
      )}
      <div className="tabs">
        {tabs.map(([id, label]) => (
          <Link key={id} to={`/settings/${id}`} aria-current={section === id ? 'page' : undefined}>
            {t(label!)}
          </Link>
        ))}
      </div>
      {section === 'profile' && <ProfileSettings user={user} onChange={onChange} />}
      {known && section === 'people' && <PeopleSettings me={user} onChange={onChange} />}
      {known && section === 'libraries' && <LibrarySettings />}
      {known && section === 'storage' && <StorageSettings />}
      {known && section === 'activity' && <ActivitySettings />}
      {known && section === 'server' && <ServerPage onChange={onChange} />}
      {section && !known && <Notice title={t('Page not found')} />}
    </main>
  );
}
