import code from '@assets/art/code.svg?raw';
import event from '@assets/art/event.svg?raw';
import film from '@assets/art/film.svg?raw';
import product from '@assets/art/product.svg?raw';
import write from '@assets/art/write.svg?raw';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { cx } from '~/lib/cx';
import { Handwriting } from './Handwriting';
import { alreadySeen, animate, motion } from './motion';
import { RisingTitle } from './RisingTitle';
import { Figure, inSky, type Member } from './team';
import h from './home.module.css';
import s from './meet-people.module.css';

interface Person {
  who: Member;
  name: string;
  made: string;
  does: string;
  hours: string;
  far: string;
  drawing: string;
}

const PEOPLE: readonly Person[] = [
  {
    who: 'meera',
    name: 'Meera',
    made: 'I redrew a clinic’s booking page so that people stopped calling to ask how it works.',
    does: 'Product designer',
    hours: '6 hours a week',
    far: 'About 2 km away',
    drawing: inSky(product),
  },
  {
    who: 'dev',
    name: 'Dev',
    made: 'I built an app that tells a building when its water tank is running low.',
    does: 'Developer',
    hours: '10 hours a week',
    far: 'About 4 km away',
    drawing: inSky(code),
  },
  {
    who: 'riya',
    name: 'Riya',
    made: 'I filmed and cut a one minute demo for a bicycle repair shop.',
    does: 'Video maker',
    hours: '4 hours a week',
    far: 'About 1 km away',
    drawing: inSky(film),
  },
  {
    who: 'farhan',
    name: 'Farhan',
    made: 'I made the cost sheet a small bakery uses to set its prices.',
    does: 'Finance',
    hours: '3 hours a week',
    far: 'About 7 km away',
    drawing: inSky(write),
  },
  {
    who: 'nisha',
    name: 'Nisha',
    made: 'I ran the opening weekend for a neighbourhood book shop.',
    does: 'Marketing',
    hours: '8 hours a week',
    far: 'About 3 km away',
    drawing: inSky(event),
  },
];

const MIDDLE = (PEOPLE.length - 1) / 2;

/** Example people as a hand of cards: the work faces you, and a card turns to show who made it. */
export function MeetPeople() {
  const fan = useRef<HTMLUListElement>(null);
  // The card turned by a tap or the keyboard. A mouse turns cards by pointing (CSS).
  const [turned, setTurned] = useState<number | null>(null);

  // The cards start as one pile in the middle and are dealt out into the fan.
  useLayoutEffect(
    () =>
      animate(fan.current, () => {
        if (alreadySeen(fan.current)) return;
        motion().gsap.from('[data-deal]', {
          x: (i: number, card: HTMLElement) => (MIDDLE - i) * card.offsetWidth,
          y: 90,
          rotation: (i: number) => (MIDDLE - i) * 5,
          duration: 1.1,
          ease: 'back.out(1.2)',
          stagger: { each: 0.09, from: 'center' },
          clearProps: 'transform',
          scrollTrigger: { trigger: fan.current, start: 'top 75%', once: true },
        });
      }),
    [],
  );

  return (
    <section id="people" className={cx(h.home, h.section, s.people)} aria-labelledby="people-title">
      <header className={s.top}>
        <Handwriting>These are examples</Handwriting>
        <RisingTitle id="people-title" lines={['People you could meet.']} />
        <p className={s.hint}>
          Start with the work. Point at a card, or tap it, to meet who made it.
        </p>
      </header>
      <ul ref={fan} className={s.fan}>
        {PEOPLE.map(({ who, name, made, does, hours, far, drawing }, i) => (
          <li
            key={who}
            className={s.slot}
            style={{ '--at': i - MIDDLE, '--drop': (i - MIDDLE) ** 2 } as CSSProperties}
          >
            <div className={s.deal} data-deal="">
              <button
                type="button"
                className={cx(s.card, turned === i && s.turned)}
                aria-pressed={turned === i}
                aria-label={`${made} Made by ${name}, ${does.toLowerCase()}, ${hours}, ${far.toLowerCase()}.`}
                onClick={() => {
                  setTurned(turned === i ? null : i);
                }}
                onBlur={() => {
                  setTurned(null);
                }}
              >
                <span className={s.turn} aria-hidden="true">
                  <span className={cx(s.face, s.front)}>
                    <span className={s.work}>
                      <img src={drawing} alt="" />
                    </span>
                    <span className={s.made}>{made}</span>
                  </span>
                  <span className={cx(s.face, s.back)}>
                    <span className={s.stand}>
                      <Figure who={who} still />
                    </span>
                    <span className={s.name}>{name}</span>
                    <span>{does}</span>
                    <span className={s.facts}>
                      <span>{hours}</span>
                      <span>{far}</span>
                    </span>
                  </span>
                </span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
