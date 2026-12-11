/** Files name languages in several ways; these all mean the same thing. */
const GROUPS = [
  ['hu', 'hun', 'hungarian', 'magyar'],
  ['en', 'eng', 'english'],
  ['ro', 'ron', 'rum', 'romanian'],
  ['de', 'deu', 'ger', 'german'],
  ['fr', 'fra', 'fre', 'french'],
  ['es', 'spa', 'spanish'],
  ['it', 'ita', 'italian'],
  ['pt', 'por', 'portuguese'],
  ['pl', 'pol', 'polish'],
  ['nl', 'nld', 'dut', 'dutch'],
  ['ru', 'rus', 'russian'],
  ['uk', 'ukr', 'ukrainian'],
  ['cs', 'ces', 'cze', 'czech'],
  ['sk', 'slk', 'slo', 'slovak'],
  ['ja', 'jpn', 'japanese'],
  ['ko', 'kor', 'korean'],
  ['zh', 'zho', 'chi', 'chinese'],
];

export function languageKey(value: string | null | undefined): string {
  const name = (value ?? '').toLowerCase().split('-')[0]!;
  return GROUPS.find((group) => group.includes(name))?.[0] ?? name;
}

export const LANGUAGE_CODES = GROUPS.map((group) => group[0]!);

/** Languages the interface is translated into, and the TMDB language each one asks for. */
export const APP_LANGUAGES: Record<string, string> = { en: 'en-US', hu: 'hu-HU', ro: 'ro-RO' };

/**
 * The country whose market a language stands for, for asking TMDB what was released there. TMDB does not
 * say whether a film was dubbed, but a film released in Hungary has very likely been dubbed or subtitled.
 */
export const MARKET: Record<string, string> = {
  hu: 'HU', en: 'US', ro: 'RO', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', pt: 'PT', pl: 'PL', nl: 'NL',
  ru: 'RU', uk: 'UA', cs: 'CZ', sk: 'SK', ja: 'JP', ko: 'KR', zh: 'CN',
};
