import { useLayoutEffect, useRef } from 'react';
import { cx } from '~/lib/cx';
import { motion, reducedMotion } from './motion';
import { Figure } from './team';
import h from './home.module.css';
import s from './curtain.module.css';

const ID = 'begin-curtain';
const SEEN = 'begin.opened';

/**
 * Shows the curtain before the first paint, so the page behind it never flashes. It runs from the
 * server's HTML; the same checks are in `firstVisit` for a page opened from inside the site.
 */
const SHOW_EARLY = `try{if(!sessionStorage.getItem('${SEEN}')&&!location.hash&&!matchMedia('(prefers-reduced-motion: reduce)').matches)document.getElementById('${ID}').hidden=false}catch(e){}`;

function firstVisit(): boolean {
  try {
    return !reducedMotion() && !window.location.hash && !sessionStorage.getItem(SEEN);
  } catch {
    return false; // storage is blocked: no curtain
  }
}

/**
 * A curtain in the page colour, once per visit: the guide lines draw, two brackets open, a
 * character steps in, and it lifts.
 */
export function Curtain() {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    if (!firstVisit()) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const { gsap } = motion();
    const ctx = gsap.context((self) => {
      const q = self.selector as gsap.utils.SelectorFunc;
      const count = { n: 0 };
      const out = q('[data-count]')[0] as HTMLElement;
      const inward = () => (q('[data-gap]')[0] as HTMLElement).offsetWidth / 2;
      gsap
        .timeline({
          onComplete: () => {
            el.hidden = true;
            try {
              sessionStorage.setItem(SEEN, '1');
            } catch {
              // It is shown again next time.
            }
          },
        })
        .from(
          q('[data-across]'),
          { scaleX: 0, duration: 0.7, ease: 'power3.inOut', stagger: 0.08 },
          0,
        )
        .from(
          q('[data-down]'),
          { scaleY: 0, duration: 0.7, ease: 'power3.inOut', stagger: 0.08 },
          0.08,
        )
        .from(
          q('[data-dot]'),
          { scale: 0, duration: 0.3, ease: 'back.out(3)', stagger: 0.05 },
          0.55,
        )
        .from(
          q('[data-rise]'),
          { yPercent: 115, duration: 0.6, ease: 'power4.out', stagger: 0.12 },
          0.2,
        )
        .from(q('[data-left]'), { x: inward, duration: 0.75, ease: 'power3.inOut' }, 0.5)
        .from(q('[data-right]'), { x: () => -inward(), duration: 0.75, ease: 'power3.inOut' }, 0.5)
        .from(
          q('[data-who]'),
          {
            yPercent: 40,
            scale: 0.6,
            autoAlpha: 0,
            transformOrigin: '50% 100%',
            duration: 0.6,
            ease: 'back.out(1.7)',
          },
          0.9,
        )
        .to(
          count,
          {
            n: 100,
            duration: 1.7,
            ease: 'power2.inOut',
            onUpdate: () => {
              out.textContent = `${String(Math.round(count.n))} %`;
            },
          },
          0,
        )
        .set(el, { attr: { 'data-lift': '' } }, 2)
        .to(
          el,
          { clipPath: 'inset(0% 3% 100% 3% round 12px)', duration: 0.7, ease: 'power3.inOut' },
          2,
        );
    }, el);
    el.dataset.play = '';
    return () => {
      ctx.revert();
      delete el.dataset.play;
      el.removeAttribute('data-lift');
    };
  }, []);

  return (
    <>
      {/* The script below may unhide it before React starts, so React leaves that difference alone. */}
      <div
        ref={root}
        id={ID}
        className={cx(h.home, s.curtain)}
        data-curtain=""
        hidden
        aria-hidden="true"
        suppressHydrationWarning
      >
        <div className={s.frame}>
          <i className={s.top} data-across="" />
          <i className={s.bottom} data-across="" />
          <i className={s.start} data-down="" />
          <i className={s.end} data-down="" />
          <b data-dot="" />
          <b data-dot="" />
          <b data-dot="" />
          <b data-dot="" />
          <p className={cx(s.say, s.first)}>
            <span className={h.mask}>
              <span data-rise="">Find your people.</span>
            </span>
          </p>
          <p className={cx(s.say, s.last)}>
            <span className={h.mask}>
              <span data-rise="">Build your thing.</span>
            </span>
          </p>
        </div>
        <div className={s.middle}>
          <span className={s.bracket} data-left="">
            (
          </span>
          <span className={s.gap} data-gap="">
            <span className={s.who} data-who="">
              <Figure who="you" />
            </span>
          </span>
          <span className={s.bracket} data-right="">
            )
          </span>
        </div>
        <p className={cx(h.hand, s.count)} data-count="">
          0 %
        </p>
      </div>
      <script dangerouslySetInnerHTML={{ __html: SHOW_EARLY }} />
    </>
  );
}
