import { t } from './i18n.ts';

/** Original profile pictures, drawn here so that nothing has to be downloaded. */
const COLOURS: [string, string][] = [
  ['#ffcb52', '#ff7b02'],
  ['#4fd1ff', '#2253d6'],
  ['#ff7a9c', '#b3175f'],
  ['#6ee7a8', '#0f7d5c'],
  ['#b79bff', '#5a2fc4'],
  ['#ff9b6a', '#c0321f'],
  ['#7ce8e0', '#12778a'],
  ['#f7a6ff', '#8522a8'],
  ['#d5ee6d', '#4f8a12'],
  ['#9fb4ff', '#2f3a8f'],
  ['#ffd7a1', '#a4602a'],
  ['#c9d2e3', '#4a556b'],
];

export const AVATAR_COUNT = COLOURS.length;

const EYES = [
  <>
    <circle cx="35" cy="42" r="6" />
    <circle cx="65" cy="42" r="6" />
  </>,
  <>
    <rect x="28" y="38" width="15" height="7" rx="3.5" />
    <rect x="57" y="38" width="15" height="7" rx="3.5" />
  </>,
  <>
    <circle cx="35" cy="42" r="7" />
    <path d="M57 44q8-10 16 0" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
  </>,
];

const MOUTHS = [
  <path key="smile" d="M32 62q18 18 36 0" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />,
  <path key="grin" d="M32 60h36a18 16 0 0 1-36 0z" />,
  <path key="smirk" d="M36 68q18 6 30-8" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />,
  <circle key="oh" cx="50" cy="67" r="8" />,
];

export function Avatar({ id, className = '' }: { id: number; className?: string }) {
  const index = ((id % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
  const [light, dark] = COLOURS[index]!;
  return (
    <svg className={`avatar ${className}`} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={`avatar-${index}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#avatar-${index})`} />
      <g fill="currentColor" color="#10131f">
        {EYES[index % EYES.length]}
        {MOUTHS[index % MOUTHS.length]}
      </g>
    </svg>
  );
}

export function AvatarPicker({ value, onChange }: { value: number; onChange: (id: number) => void }) {
  return (
    <fieldset className="avatar-picker">
      <legend>{t('Picture')}</legend>
      {COLOURS.map((_, id) => (
        <button type="button" key={id} aria-pressed={id === value} aria-label={t('Picture {n}', { n: id + 1 })} onClick={() => onChange(id)}>
          <Avatar id={id} />
        </button>
      ))}
    </fieldset>
  );
}
