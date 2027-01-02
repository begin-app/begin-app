/**
 * The Begin icon set used inside the app picture on the landing page: a 24 grid and one round
 * 1.5px stroke. `outline` is the main closed shape, `inside` its details, `open` the loose strokes.
 */
interface Glyph {
  outline: readonly string[];
  inside?: readonly string[];
  open?: readonly string[];
}

const circle = (x: number, y: number, r: number) => {
  const [X, top, R, d] = [x, y - r, r, 2 * r].map(String) as [string, string, string, string];
  return `M${X} ${top}a${R} ${R} 0 1 1 0 ${d}a${R} ${R} 0 1 1 0-${d}z`;
};

const ICONS = {
  home: {
    outline: ['M4 10.4 12 4l8 6.4v8.6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z'],
    inside: ['M10 20.5v-4.5a2 2 0 0 1 4 0v4.5'],
  },
  calls: {
    outline: ['M4.5 9.5h2.8l7.7-4.3v13.6l-7.7-4.3H4.5a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z'],
    open: ['M7.5 14.6 8.8 19h2.4l-1-3.7', 'M18.5 9.2a3.6 3.6 0 0 1 0 5.6'],
  },
  people: {
    outline: [circle(9, 7.8, 3.3), 'M3 19.5c.3-3.3 2.8-5.5 6-5.5s5.7 2.2 6 5.5z'],
    open: ['M15.5 4.7a3.1 3.1 0 0 1 0 6.2', 'M17.5 14.3c2 .6 3.3 2.6 3.5 5.2'],
  },
  ventures: {
    outline: ['M12 3.2c2.9 1.9 4.4 4.9 4.4 8.8L15 16H9l-1.4-4c0-3.9 1.5-6.9 4.4-8.8z'],
    inside: [circle(12, 10, 1.7)],
    open: [
      'M7.7 12.6 5.2 15.6V18l3.2-1.5',
      'M16.3 12.6l2.5 3V18l-3.2-1.5',
      'M10.6 19.2 12 20.8l1.4-1.6',
    ],
  },
  requests: {
    outline: [
      'M3.5 13.5 6 5.6a1.5 1.5 0 0 1 1.4-1.1h9.2a1.5 1.5 0 0 1 1.4 1.1l2.5 7.9v5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z',
    ],
    inside: ['M3.5 13.5H8l1.5 2.5h5l1.5-2.5h4.5'],
  },
  messages: {
    outline: [
      'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5h-7.3L6 20.2V17A2.5 2.5 0 0 1 4 14.5z',
    ],
    inside: ['M8.5 9h7', 'M8.5 12.4h4.2'],
  },
  bell: {
    outline: ['M6.5 16v-5a5.5 5.5 0 0 1 11 0v5l1.5 2h-14z'],
    open: ['M10 20.5a2.3 2.3 0 0 0 4 0'],
  },
  search: { outline: [circle(10.5, 10.5, 6.5)], open: ['M15.4 15.4 20 20'] },
  heart: {
    outline: [
      'M12 19.6s-7.6-4.3-7.6-9.9a4.2 4.2 0 0 1 7.6-2.5 4.2 4.2 0 0 1 7.6 2.5c0 5.6-7.6 9.9-7.6 9.9z',
    ],
  },
  bookmark: { outline: ['M6.5 4.5h11v15.2L12 15.6l-5.5 4.1z'] },
} satisfies Record<string, Glyph>;

export type IconName = keyof typeof ICONS;

/** A decorative icon in the text colour; `solid` fills it and draws its details in white. */
export function Icon({ name, solid }: { name: IconName; solid?: boolean }) {
  const { outline, inside, open }: Glyph = ICONS[name];
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {outline.map((d) => (
        <path key={d} d={d} fill={solid ? 'currentColor' : undefined} />
      ))}
      {inside?.map((d) => (
        <path key={d} d={d} stroke={solid ? '#fff' : undefined} />
      ))}
      {open?.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
