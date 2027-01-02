import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router';
import { cx } from '~/lib/cx';
import { animate, motion } from './motion';
import { Wordmark } from './Wordmark';
import h from './home.module.css';
import s from './ending.module.css';

/** Each word of the closing line, and how far below its place it starts, in % of its height. */
const WORDS = [
  ['Find', 35],
  ['your', 136],
  ['people.', 66],
  ['Build', 185],
  ['your', 97],
  ['thing.', 154],
] as const;

/**
 * The end of the page: the closing line levels out word by word, then the way in and the last
 * links, and the big "begin" on the bottom edge with the character moving about in it.
 */
export function Ending() {
  const motto = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(
    () =>
      animate(motto.current, () => {
        motion().gsap.fromTo(
          '[data-word]',
          { yPercent: (i: number) => WORDS[i]?.[1] ?? 0 },
          {
            yPercent: 0,
            ease: 'none',
            scrollTrigger: {
              trigger: motto.current,
              start: 'top bottom',
              // "clamp": where the page is too short to scroll that far, it still finishes.
              end: 'clamp(top 30%)',
              scrub: 0.3,
            },
          },
        );
      }),
    [],
  );

  return (
    <footer className={cx(h.home, s.ending)}>
      <h2 ref={motto} className={s.motto} aria-label="Find your people. Build your thing.">
        {WORDS.map(([word], i) => (
          <span key={i} data-word="" aria-hidden="true">
            {word}
          </span>
        ))}
      </h2>
      <div className={s.ways}>
        <Link to="/signup" className={h.pill}>
          Find your people
        </Link>
        <nav className={s.links} aria-label="Footer">
          <a href="#steps">How it works</a>
          <Link to="/signup">Show your work</Link>
          <a href="#questions">Questions</a>
          <Link to="/login">Log in</Link>
        </nav>
      </div>
      <p className={s.small}>
        <span>Begin is free while we are starting out.</span>
        <span>The people, startups and work on this page are examples.</span>
      </p>
      <Wordmark />
    </footer>
  );
}
