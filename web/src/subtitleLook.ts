import type { CSSProperties } from 'react';
import type { SubtitleLook } from './api.ts';

/** Each choice as the page draws it: a factor for the size, a share of the height, a colour. */
export const SIZES: Record<string, number> = { small: 0.75, medium: 1, large: 1.35, huge: 1.8 };
export const HEIGHTS: Record<string, number> = { low: 3, normal: 9, high: 15, highest: 22 };
export const COLORS: Record<string, string> = { white: '#ffffff', yellow: '#ffe14a', cyan: '#7be8ff', green: '#8dff7a' };

/** Style for the element that shows subtitles; the stylesheet reads the two variables. */
export const captionStyle = (look: SubtitleLook): CSSProperties =>
  ({
    '--cap-scale': SIZES[look.size] ?? 1,
    '--cap-bottom': HEIGHTS[look.height] ?? 9,
    color: COLORS[look.color] ?? COLORS.white,
  }) as CSSProperties;
