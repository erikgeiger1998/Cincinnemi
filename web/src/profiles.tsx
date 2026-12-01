import { useEffect, useRef, useState } from 'react';
import { api, type Profile, type User } from './api.ts';
import { Avatar } from './avatars.tsx';
import { Icon, Link } from './components.tsx';
import { navigate, useLocation } from './hooks.ts';
import { t } from './i18n.ts';
import { Field, Form } from './ui.tsx';

const Logo = () => (
  <p className="logo stacked">
    <img src="/logo.svg" alt="" />
    <span>
      Cinci<b>nnemi</b>
    </span>
  </p>
);

export function SignInPage({
  setup,
  codeNeeded = true,
  onDone,
  onBack,
}: {
  setup: boolean;
  codeNeeded?: boolean;
  onDone: () => void;
  onBack?: () => void;
}) {
  return (
    <div className="sign-in">
      <div className="panel">
        <Logo />
        <h1>{t(setup ? 'Create the first account' : 'Sign in')}</h1>
        {setup && (
          <p className="muted">
            {t(codeNeeded ? 'The setup code is printed in the server log. This account manages the server.' : 'This account manages the server.')}
          </p>
        )}
        <Form
          label={t(setup ? 'Create account' : 'Sign in')}
          submit={async (values) => {
            await api(setup ? '/setup' : '/login', { body: values });
            onDone();
          }}
        >
          {setup && codeNeeded && <Field label={t('Setup code')} name="code" autoComplete="off" />}
          <Field label={t('Username')} name="username" autoComplete="username" />
          <Field
            label={t(setup ? 'Password (at least 10 characters)' : 'Password')}
            name="password"
            type="password"
            autoComplete={setup ? 'new-password' : 'current-password'}
            minLength={setup ? 10 : undefined}
          />
        </Form>
        {onBack && (
          <button className="button back" onClick={onBack}>
            {t('Back to profiles')}
          </button>
        )}
      </div>
    </div>
  );
}

/** The "Who's watching?" screen with the profiles used on this device. */
export function ProfilesPage({
  profiles,
  onDone,
  onAdd,
  reload,
}: {
  profiles: Profile[];
  onDone: () => void;
  onAdd: () => void;
  reload: () => void;
}) {
  const [locked, setLocked] = useState<Profile | null>(null);
  const [managing, setManaging] = useState(false);
  const [problem, setProblem] = useState('');

  const choose = (profile: Profile) => {
    setProblem('');
    if (managing) {
      api(`/profiles/${profile.id}`, { method: 'DELETE' }).then(reload, (e: Error) => setProblem(e.message));
    } else if (profile.needsPassword) setLocked(profile);
    else {
      api('/profiles/switch', { body: { userId: profile.id } }).then(onDone, () => setLocked(profile));
    }
  };

  if (locked) {
    return (
      <div className="who">
        <Avatar id={locked.avatar} className="big" />
        <h1>{locked.name}</h1>
        <div className="panel">
          <Form
            label={t('Continue')}
            submit={async ({ password }) => {
              await api('/login', { body: { username: locked.username, password } });
              onDone();
            }}
          >
            <Field label={t('Password')} name="password" type="password" autoComplete="current-password" autoFocus />
          </Form>
        </div>
        <button className="button" onClick={() => setLocked(null)}>
          {t('Back')}
        </button>
      </div>
    );
  }

  return (
    <div className="who">
      <Logo />
      <h1>{t(managing ? 'Remove profiles from this device' : 'Who’s watching?')}</h1>
      <ul className="people">
        {profiles.map((profile) => (
          <li key={profile.id}>
            <button className="person" onClick={() => choose(profile)}>
              <span className="face">
                <Avatar id={profile.avatar} />
                {managing ? (
                  <span className="overlay">
                    <Icon name="close" />
                  </span>
                ) : (
                  profile.needsPassword && (
                    <span className="corner" title={t('Needs a password')}>
                      <Icon name="lock" />
                    </span>
                  )
                )}
              </span>
              <span>{profile.name}</span>
            </button>
          </li>
        ))}
        {!managing && (
          <li>
            <button className="person" onClick={onAdd}>
              <span className="face add">
                <Icon name="plus" />
              </span>
              <span>{t('Add profile')}</span>
            </button>
          </li>
        )}
      </ul>
      {problem && <p className="error">{problem}</p>}
      <button className="button" onClick={() => setManaging(!managing)}>
        {t(managing ? 'Done' : 'Manage this device')}
      </button>
    </div>
  );
}

/** The picture in the top bar, with quick switching between profiles. */
export function ProfileMenu({ user, profiles, onChange }: { user: User; profiles: Profile[]; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const url = useLocation();

  useEffect(() => setOpen(false), [url.href]);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !box.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const go = (request: Promise<unknown>) =>
    request.finally(() => {
      navigate('/', true);
      onChange();
    });
  const leave = () => go(api('/profiles/leave', { method: 'POST' }));

  return (
    <div className="profile-menu" ref={box}>
      <button aria-label={t('Profile menu for {name}', { name: user.name })} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Avatar id={user.avatar} />
      </button>
      {open && (
        <div className="dropdown">
          <strong>{user.name}</strong>
          {profiles
            .filter((p) => p.id !== user.id)
            .map((p) => (
              <button
                key={p.id}
                onClick={() =>
                  p.needsPassword ? leave() : go(api('/profiles/switch', { body: { userId: p.id } }))
                }
              >
                <Avatar id={p.avatar} />
                {p.name}
                {p.needsPassword && <Icon name="lock" />}
              </button>
            ))}
          <hr />
          <button onClick={leave}>{t('Switch or add profile')}</button>
          <Link to="/settings">{t('Settings')}</Link>
          <button onClick={() => go(api('/logout', { method: 'POST' }))}>{t('Sign out')}</button>
        </div>
      )}
    </div>
  );
}
