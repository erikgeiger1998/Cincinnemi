/**
 * The menu on a television: a narrow column of icons down the left edge, which opens
 * over the page while the remote or the pointer is on it.
 */
import { api, type Card, type User } from './api.ts';
import { Avatar } from './avatars.tsx';
import { navigate, useApi } from './hooks.ts';
import { Icon } from './icons.tsx';
import { t } from './i18n.ts';
import { inStoreApp } from './store.ts';
import { useRequesting } from './requesting.ts';
import { focusPage } from './tv.ts';

export function Rail({ path, user, onChange }: { path: string; user: User; onChange: () => void }) {
  /** Opens a page and hands the remote over to it. */
  const open = (to: string) => {
    navigate(to);
    focusPage();
  };
  const requesting = useRequesting();
  const item = (to: string, icon: Parameters<typeof Icon>[0]['name'], label: string) => {
    const here = to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);
    return (
      <button
        className="rail-item"
        aria-current={here ? 'page' : undefined}
        // Pages the menu does not list, such as one title, open the menu here.
        data-home={to === '/' ? true : undefined}
        onClick={() => open(to)}
      >
        <Icon name={icon} />
        <span>{label}</span>
      </button>
    );
  };
  return (
    <nav className="rail">
      <p className="rail-logo" aria-hidden="true">
        <img src="/mark.svg" alt="" />
        <span>
          Cinci<b>nnemi</b>
        </span>
      </p>
      <button
        className="rail-item"
        aria-label={t('Switch or add profile')}
        onClick={() =>
          api('/profiles/leave', { method: 'POST' }).finally(() => {
            navigate('/', true);
            onChange();
          })
        }
      >
        <Avatar id={user.avatar} />
        <span>{user.name}</span>
      </button>
      {item('/search', 'search', t('Search'))}
      {item('/', 'home', t('Home'))}
      {item('/movies', 'film', t('Movies'))}
      {item('/shows', 'series', t('TV shows'))}
      {item('/my-list', 'heart', t('My list'))}
      {requesting.movies && item('/discover', 'search', t('Discover'))}
      {requesting.any && item('/requests', 'film', t('Requests'))}
      <button
        className="rail-item"
        onClick={() => api<Card>('/surprise').then((card) => open(`/title/${card.id}`), () => {})}
      >
        <Icon name="dice" />
        <span>{t('Surprise me')}</span>
      </button>
      {item('/settings', 'settings', t('Settings'))}
    </nav>
  );
}
