import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Link } from 'react-router';
import { cx } from '~/lib/cx';
import { Handwriting } from './Handwriting';
import { animate, motion } from './motion';
import { OnePage } from './OnePage';
import { RisingTitle } from './RisingTitle';
import h from './home.module.css';
import s from './six-places.module.css';

/** Where founders ask today, and what they get. `at` is the column and row on an 8 by 4 grid. */
const PLACES = [
  { name: 'Group chats', get: 'Your message is gone in an hour.', at: [1, 1] },
  { name: 'Friends of friends', get: 'You only reach who you already know.', at: [3, 1] },
  { name: 'Job boards', get: 'They are made for bigger companies.', at: [5, 1] },
  { name: 'Social posts', get: 'You get likes and very few answers.', at: [3, 3] },
  { name: 'Meetups', get: 'You hope the right person comes.', at: [5, 3] },
  { name: 'Cold messages', get: 'You write first and learn later.', at: [7, 3] },
] as const;

/** What asking looks like today, and then the whole search gathered into one page. */
export function SixPlaces() {
  const grid = useRef<HTMLUListElement>(null);

  useLayoutEffect(
    () =>
      animate(grid.current, () => {
        motion()
          .gsap.timeline({
            scrollTrigger: {
              trigger: grid.current,
              start: 'top 75%',
              end: 'top 12%',
              scrub: 0.3,
            },
          })
          .from('[data-place]', {
            autoAlpha: 0,
            scale: 0.55,
            rotation: (i: number) => (i % 2 ? 6 : -6),
            duration: 0.6,
            ease: 'back.out(1.6)',
            stagger: 0.35,
          });
      }),
    [],
  );

  return (
    <section id="places" className={cx(h.home, h.section, s.places)} aria-labelledby="places-title">
      <div className={s.top}>
        <Handwriting>Where you ask today</Handwriting>
        <RisingTitle
          id="places-title"
          lines={['Finding one person should', 'not take six places.']}
        />
      </div>

      <ul ref={grid} className={s.grid}>
        {PLACES.map(({ name, get, at: [column, row] }) => (
          <li
            key={name}
            data-place=""
            className={s.card}
            style={{ '--column': column, '--row': row } as CSSProperties}
          >
            <b>{name}</b>
            <span>{get}</span>
          </li>
        ))}
      </ul>

      <OnePage />

      <div className={s.band}>
        <RisingTitle
          as="h3"
          size="statement"
          lines={['Stop asking around. Start meeting people.']}
        />
        <Link className={h.pill} to="/signup">
          Find your people
        </Link>
      </div>
    </section>
  );
}
