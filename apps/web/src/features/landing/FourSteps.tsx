import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { cx } from '~/lib/cx';
import { Handwriting } from './Handwriting';
import { animate, motion, stride } from './motion';
import { RisingTitle } from './RisingTitle';
import { BODY, Figure } from './team';
import h from './home.module.css';
import s from './four-steps.module.css';

const STEPS = [
  {
    title: 'Say who you need',
    text: 'Write one task, the time it takes and what you can offer.',
  },
  { title: 'Open their work', text: 'Look at what people nearby have already made.' },
  { title: 'Say hello', text: 'Send a request. When they accept, you can talk.' },
  { title: 'Start building', text: 'Agree on a first task and begin together.' },
] as const;

/** Where the character stands, in % of the stairs, `climbed` steps above the first. */
export function standAt(climbed: number): { left: number; bottom: number } {
  const hop = Math.sin((climbed % 1) * Math.PI) * 7;
  return { left: 12.5 + climbed * 25, bottom: 40 + climbed * 12 + hop };
}

/** Four steps drawn as stairs. Your character climbs them as you scroll. */
export function FourSteps() {
  const stairs = useRef<HTMLDivElement>(null);
  const walker = useRef<HTMLSpanElement>(null);

  useLayoutEffect(
    () =>
      animate(stairs.current, () => {
        const { gsap, ScrollTrigger } = motion();
        gsap.matchMedia().add('(min-width: 768px)', () => {
          const el = walker.current;
          if (!el) return;
          const figure = el.querySelector('svg');
          const now = { climbed: 0 };
          const place = () => {
            const { left, bottom } = standAt(now.climbed);
            el.style.left = `${String(left)}%`;
            el.style.bottom = `${String(bottom)}%`;
            stride(figure, now.climbed * 320);
          };
          // The scroll only chooses the step. The climb itself always finishes, so nobody stops
          // in mid-air.
          let goal = 0;
          const climb = ({ progress }: { progress: number }) => {
            const next = Math.round(progress * (STEPS.length - 1));
            if (next === goal) return;
            goal = next;
            gsap.to(now, {
              climbed: next,
              duration: 0.7,
              ease: 'power1.inOut',
              overwrite: true,
              onUpdate: place,
            });
          };
          place();
          ScrollTrigger.create({
            trigger: stairs.current,
            start: 'top 32%',
            end: 'top -15%',
            onUpdate: climb,
            onRefresh: climb,
          });
          return () => {
            el.style.removeProperty('left');
            el.style.removeProperty('bottom');
          };
        });
      }),
    [],
  );

  return (
    <section id="steps" className={cx(h.home, h.section)} aria-labelledby="steps-title">
      <header className={s.top}>
        <Handwriting>How it goes</Handwriting>
        <RisingTitle id="steps-title" lines={['Four steps to a first day together.']} />
      </header>
      <div ref={stairs} className={s.stairs}>
        <span
          ref={walker}
          className={s.walker}
          style={{ '--body': BODY.you } as CSSProperties}
          aria-hidden="true"
        >
          <Figure who="you" />
        </span>
        <ol>
          {STEPS.map(({ title, text }, i) => (
            <li key={title} style={{ '--i': i } as CSSProperties}>
              <span className={h.hand} aria-hidden="true">
                {i + 1}
              </span>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
