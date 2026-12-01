import { api } from './api.ts';
import { t } from './i18n.ts';
import { Field, Form } from './ui.tsx';

/** Lets an administrator identify a title that was not found, or matched wrongly. */
export function MatchForm({ id, title, onDone }: { id: number; title: string; onDone: () => void }) {
  return (
    <Form
      label={t('Get details')}
      done={t('Details updated.')}
      submit={async ({ imdbId }) => {
        await api(`/items/${id}/match`, { body: { imdbId } });
        onDone();
      }}
    >
      <Field label={t('IMDb ID or page address')} name="imdbId" placeholder="tt0099785" autoComplete="off" />
      <a
        className="hint"
        href={`https://www.imdb.com/find/?q=${encodeURIComponent(title)}`}
        target="_blank"
        rel="noreferrer"
      >
        {t('Look up “{title}” on IMDb', { title })}
      </a>
    </Form>
  );
}
