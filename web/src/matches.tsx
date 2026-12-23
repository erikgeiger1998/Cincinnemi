/** What else can be downloaded when Radarr or Sonarr has no exact match for a request. */
import { useState } from 'react';
import { api, type Match, type MatchSummary } from './api.ts';
import { Icon } from './icons.tsx';
import { languageName, size } from './format.ts';
import { t } from './i18n.ts';

type Service = 'radarr' | 'sonarr';

/** One line about a request that nothing is being downloaded for. */
export function searchingText(progress: { starting?: boolean; matches?: MatchSummary | null }): string {
  const { starting, matches } = progress;
  if (starting) return t('The download is starting…');
  if (!matches || matches.exact) return t('Found. Looking for a download…');
  return matches.count
    ? t('No exact match. Other versions available: {count}', { count: matches.count })
    : t('0 matches: there is nothing to download right now.');
}

const SHOWN = 6;

function reasons(match: Match): string {
  return match.reasons
    .map(({ kind, text }) => {
      switch (kind) {
        case 'language': return t('Another language');
        case 'quality': return t('Another quality');
        case 'large': return t('Larger than allowed');
        case 'small': return t('Unusually small');
        case 'sources': return t('Few or no sources');
        case 'unreleased': return t('Not released yet');
        // Rare ones are shown in Radarr's or Sonarr's own words.
        default: return text;
      }
    })
    .filter((text, i, all) => all.indexOf(text) === i)
    .join(' · ');
}

/** A button that lists what is available, each with Download. */
export function AvailableVersions({ service, id, summary, onChosen }: {
  service: Service;
  id: number;
  summary: MatchSummary | null | undefined;
  onChosen: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [seasons, setSeasons] = useState<number[] | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<'look' | 'choose' | null>(null);
  const [problem, setProblem] = useState('');
  const path = `/${service}/requests/${id}/matches`;

  const look = async (wanted: number | null) => {
    setOpen(true);
    setBusy('look');
    setProblem('');
    setMatches(null);
    setAll(false);
    try {
      let from = wanted;
      if (service === 'sonarr' && from === null) {
        const known = (await api<{ seasons: number[] }>(path)).seasons;
        setSeasons(known);
        // The first season that is known to have something.
        from = summary?.seasons?.find((s) => s.count && known.includes(s.season))?.season ?? known[0] ?? null;
        if (from === null) return setMatches([]);
      }
      setSeason(from);
      setMatches((await api<{ matches: Match[] }>(from === null ? path : `${path}?season=${from}`)).matches);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const choose = (match: Match) => {
    setBusy('choose');
    setProblem('');
    api(path, { body: { key: match.key, season } })
      .then(
        () => {
          setOpen(false);
          onChosen();
        },
        (e: Error) => setProblem(e.message),
      )
      .finally(() => setBusy(null));
  };

  if (!open) {
    // It says "0 matches" already; asking again starts a new search.
    if (summary?.count === 0) return null;
    return (
      <button type="button" className="button small" onClick={() => void look(null)}>
        <Icon name="search" /> {summary?.count ? t('Show available versions') : t('See what is available')}
      </button>
    );
  }
  return (
    <section className="languages matches" aria-label={t('Available versions')}>
      <div className="matches-head">
        <strong>{t('Available versions')}</strong>
        {seasons && seasons.length > 1 && (
          <select aria-label={t('Season')} value={season ?? ''} disabled={busy !== null} onChange={(e) => void look(Number(e.target.value))}>
            {seasons.map((n) => (
              <option key={n} value={n}>{n ? t('Season {n}', { n }) : t('Specials')}</option>
            ))}
          </select>
        )}
        <button type="button" className="button small" onClick={() => setOpen(false)}>{t('Close')}</button>
      </div>
      {busy === 'look' && <p className="muted" role="status">{t('Checking… this can take a minute')}</p>}
      {matches?.length === 0 && <p className="muted" role="status">{t('0 matches: there is nothing to download right now.')}</p>}
      {matches && matches.length > 0 && (
        <ul>
          {(all ? matches : matches.slice(0, SHOWN)).map((match) => (
            <li key={match.key}>
              <span>
                <strong>
                  {[match.languages.map(languageName).join(', '), match.quality].filter(Boolean).join(' · ') || match.title}
                </strong>
                <small>
                  {[
                    match.bytes ? size(match.bytes) : null,
                    service === 'sonarr' ? (match.episodes ? t('Episodes: {list}', { list: match.episodes.join(', ') }) : t('Whole season')) : null,
                    match.seeders !== null ? t('Sources: {count}', { count: match.seeders }) : null,
                  ].filter(Boolean).join(' · ')}
                </small>
                <small>{match.reasons.length ? reasons(match) : t('Exact match')}</small>
                <small className="release-name">{match.title}</small>
              </span>
              {match.blocked ? (
                <small>{t('Only an administrator can choose it')}</small>
              ) : (
                <button type="button" className="button small" disabled={busy !== null} onClick={() => choose(match)}>
                  <Icon name="download" /> {t('Download')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {matches && !all && matches.length > SHOWN && (
        <button type="button" className="button small" onClick={() => setAll(true)}>{t('Show more')}</button>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
