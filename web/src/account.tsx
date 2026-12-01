import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, type ScanInfo, type User } from './api.ts';
import { useApi } from './hooks.ts';

/** A form that shows what went wrong and cannot be submitted twice. */
function Form({
  submit,
  label,
  done,
  children,
}: {
  submit: (values: Record<string, string>) => Promise<unknown>;
  label: string;
  done?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setBusy(true);
    setMessage(null);
    try {
      await submit(values);
      form.reset();
      if (done) setMessage({ text: done, failed: false });
    } catch (error) {
      setMessage({ text: (error as Error).message, failed: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={onSubmit}>
      {children}
      {message && (
        <p className={message.failed ? 'error' : 'success'} role="status">
          {message.text}
        </p>
      )}
      <button className="button primary" disabled={busy}>
        {label}
      </button>
    </form>
  );
}

function Field(props: { label: string; name: string; type?: string; autoComplete?: string; minLength?: number }) {
  const { label, ...input } = props;
  return (
    <label>
      {label}
      <input {...input} required autoCapitalize="none" spellCheck={false} />
    </label>
  );
}

export function SignInPage({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  return (
    <div className="sign-in">
      <div className="panel">
        <p className="logo">
          Cinci<span>nnemi</span>
        </p>
        <h1>{setup ? 'Create the first account' : 'Sign in'}</h1>
        {setup && <p className="muted">The setup code is printed in the server log. This account manages the server.</p>}
        <Form
          label={setup ? 'Create account' : 'Sign in'}
          submit={async (values) => {
            await api(setup ? '/setup' : '/login', { body: values });
            onDone();
          }}
        >
          {setup && <Field label="Setup code" name="code" autoComplete="off" />}
          <Field label="Username" name="username" autoComplete="username" />
          <Field
            label={setup ? 'Password (at least 10 characters)' : 'Password'}
            name="password"
            type="password"
            autoComplete={setup ? 'new-password' : 'current-password'}
            minLength={setup ? 10 : undefined}
          />
        </Form>
      </div>
    </div>
  );
}

function LibraryPanel() {
  const { data, error, reload } = useApi<ScanInfo>('/scan');
  const [problem, setProblem] = useState('');
  const running = data?.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, 1500);
    return () => clearInterval(timer);
  }, [running, reload]);
  if (!data) return <p className="muted">{error ?? 'Loading…'}</p>;
  const folders = [...data.folders.movies, ...data.folders.shows];
  return (
    <section className="panel">
      <h2>Library</h2>
      <p>
        Movies: {data.counts.movies} · TV shows: {data.counts.shows} · Episodes: {data.counts.episodes}
      </p>
      {folders.length ? (
        <ul className="plain">
          {data.folders.movies.map((path) => (
            <li key={`m${path}`}>
              Movies: <code>{path}</code>
            </li>
          ))}
          {data.folders.shows.map((path) => (
            <li key={`s${path}`}>
              TV shows: <code>{path}</code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="error">
          No folders configured. Set CINCINNEMI_MOVIES and CINCINNEMI_SHOWS on the server, then restart it.
        </p>
      )}
      <button
        className="button primary"
        disabled={data.running}
        onClick={() => api('/scan', { method: 'POST' }).then(reload, (e: Error) => setProblem(e.message))}
      >
        {data.running ? `Scanning… ${data.processed} of ${data.total}` : 'Scan now'}
      </button>
      {problem && <p className="error">{problem}</p>}
      {data.problems.length > 0 && (
        <details>
          <summary>{data.problems.length} problems in the last scan</summary>
          <ul>
            {data.problems.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function UsersPanel({ me }: { me: User }) {
  const { data, error, reload } = useApi<User[]>('/users');
  const [confirming, setConfirming] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  return (
    <section className="panel">
      <h2>People</h2>
      {error && <p className="error">{error}</p>}
      <ul className="users">
        {data?.map((user) => (
          <li key={user.id}>
            <span>
              {user.username} {user.isAdmin && <small>Administrator</small>}
            </span>
            {user.id !== me.id && (
              <button
                className="button small"
                onBlur={() => setConfirming(null)}
                onClick={() => {
                  if (confirming !== user.id) return setConfirming(user.id);
                  api(`/users/${user.id}`, { method: 'DELETE' }).then(reload, (e: Error) => setProblem(e.message));
                }}
              >
                {confirming === user.id ? 'Delete for good?' : 'Delete'}
              </button>
            )}
          </li>
        ))}
      </ul>
      {problem && <p className="error">{problem}</p>}
      <h3>Add someone</h3>
      <Form
        label="Add account"
        done="Account added."
        submit={async (values) => {
          await api('/users', { body: { ...values, isAdmin: values.isAdmin === 'on' } });
          reload();
        }}
      >
        <Field label="Username" name="username" autoComplete="off" />
        <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={10} />
        <label className="check">
          <input type="checkbox" name="isAdmin" /> Can manage the server
        </label>
      </Form>
    </section>
  );
}

export function SettingsPage({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
  return (
    <main className="page settings">
      <div className="page-head">
        <h1>Settings</h1>
      </div>
      {user.isAdmin && <LibraryPanel />}
      {user.isAdmin && <UsersPanel me={user} />}
      <section className="panel">
        <h2>Your account</h2>
        <p>
          Signed in as <strong>{user.username}</strong>
        </p>
        <Form label="Change password" done="Password changed." submit={(values) => api('/password', { body: values })}>
          <Field label="Current password" name="current" type="password" autoComplete="current-password" />
          <Field label="New password" name="next" type="password" autoComplete="new-password" minLength={10} />
        </Form>
        <button className="button" onClick={() => api('/logout', { method: 'POST' }).finally(onSignedOut)}>
          Sign out
        </button>
      </section>
    </main>
  );
}
