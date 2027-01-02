import { useLayoutEffect, useRef } from 'react';
import { cx } from '~/lib/cx';
import { animate, motion } from './motion';
import { Figure } from './team';
import h from './home.module.css';
import s from './asking.module.css';

const ASKS = [
  'Anyone know a designer?',
  'Posting this again',
  'My cousin makes websites',
  'Is this still open?',
  'Can you share this?',
  'Let me ask around',
  'Send me your portfolio',
  'Any developers here?',
  'Who was that person?',
  'They never replied',
  'Try another group',
] as const;

/**
 * The problem: a sentence that gets pulled apart by everything a founder hears when they ask
 * around. The screen holds still while the sentence opens and the messages fill the gap.
 */
export function Asking() {
  const root = useRef<HTMLElement>(null);

  useLayoutEffect(
    () =>
      animate(root.current, () => {
        const el = root.current;
        const stage = el?.querySelector<HTMLElement>('[data-stage]');
        const left = el?.querySelector<HTMLElement>('[data-left]');
        const right = el?.querySelector<HTMLElement>('[data-right]');
        if (!el || !stage || !left || !right) return;
        const { gsap } = motion();
        const line = () => parseFloat(getComputedStyle(left).lineHeight);
        const midX = () => stage.clientWidth / 2;
        const midY = () => stage.clientHeight / 2;
        const narrow = () => stage.clientWidth < 768;
        const side = () => (narrow() ? '6%' : '17%');

        // Opens from a rounded card to the full width, and closes again on the way out.
        gsap.fromTo(
          stage,
          { clipPath: 'inset(0% 3% 0% 3% round 12px)' },
          {
            clipPath: 'inset(0% 0% 0% 0% round 0px)',
            ease: 'none',
            scrollTrigger: { trigger: el, start: 'top bottom', end: 'top top', scrub: true },
          },
        );
        gsap.fromTo(
          stage,
          { clipPath: 'inset(0% 0% 0% 0% round 0px)' },
          {
            clipPath: 'inset(0% 2% 2% 2% round 12px)',
            ease: 'none',
            immediateRender: false,
            scrollTrigger: { trigger: el, start: 'bottom bottom', end: 'bottom top', scrub: true },
          },
        );
        // White around the card on the way in, pale blue on the way out.
        gsap.fromTo(
          el,
          { backgroundColor: '#ffffff' },
          {
            backgroundColor: 'var(--c2)',
            duration: 0.01,
            scrollTrigger: {
              trigger: el,
              start: 'top top',
              toggleActions: 'play none none reverse',
            },
          },
        );

        // The two halves start as one sentence in the middle and move to their corners.
        gsap.set('[data-ask]', { scale: 0, autoAlpha: 0 });
        gsap
          .timeline({
            defaults: { ease: 'power3.inOut', duration: 1 },
            scrollTrigger: {
              trigger: el,
              start: 'top top',
              end: 'bottom 150%',
              scrub: 0.3,
              invalidateOnRefresh: true,
            },
          })
          .from('[data-frame]', { left: side, right: side, top: '30%', bottom: '30%' }, 0)
          .from(
            left,
            {
              x: () => (narrow() ? 0 : midX() - 10 - left.offsetLeft - left.offsetWidth),
              y: () =>
                (narrow()
                  ? midY() - left.offsetHeight - 24
                  : midY() + line() / 2 - left.offsetHeight) - left.offsetTop,
            },
            0,
          )
          .from(
            right,
            {
              x: () => (narrow() ? 0 : midX() + 10 - right.offsetLeft),
              y: () => (narrow() ? midY() + 24 : midY() - line() / 2) - right.offsetTop,
            },
            0,
          )
          .to(
            '[data-ask]',
            {
              scale: 1,
              autoAlpha: 1,
              duration: 0.5,
              ease: 'back.out(1.3)',
              stagger: { each: 0.06, from: 5 },
            },
            0.6,
          )
          .from('[data-blur]', { scale: 1.12 }, 0);
      }),
    [],
  );

  return (
    <section
      id="lost"
      ref={root}
      className={cx(h.home, s.asking)}
      aria-label="Startups ask everywhere for one good person nearby"
    >
      <div className={s.stage} data-stage="">
        <div className={s.blur} data-blur="" aria-hidden="true">
          <Figure who="you" still />
        </div>
        <div className={s.frame} data-frame="" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <b />
          <b />
          <b />
          <b />
        </div>
        <p className={cx(h.title, s.half, s.left)} data-left="">
          Startups keep
          <br />
          asking around{' '}
          <span className={s.bracket} aria-hidden="true">
            (
          </span>
        </p>
        <ul className={s.asks}>
          {ASKS.map((ask) => (
            <li key={ask} data-ask="">
              {ask}
            </li>
          ))}
        </ul>
        <p className={cx(h.title, s.half, s.right)} data-right="">
          <span className={s.bracket} aria-hidden="true">
            )
          </span>{' '}
          for one good
          <br />
          person nearby
        </p>
      </div>
    </section>
  );
}
