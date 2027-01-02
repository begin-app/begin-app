import product from '@assets/art/product.svg?raw';
import { useLayoutEffect, useRef } from 'react';
import { cx } from '~/lib/cx';
import { Icon } from './icons';
import { animate, motion } from './motion';
import { RisingTitle } from './RisingTitle';
import { Figure, inSky } from './team';
import h from './home.module.css';
import s from './one-page.module.css';

/** How each piece is tilted while it waits at the side. */
const TILT = [-5, 4, 3, -4, -3, 5] as const;
/** How far down the screen the three pieces on each side wait. */
const WAIT = [0.34, 0.58, 0.82] as const;
const HOURS = Array.from({ length: 10 }, (_, i) => i < 4);

/** Middle of `el` inside `stage`, from the layout alone, so its current movement does not count. */
function middle(el: HTMLElement, stage: HTMLElement) {
  let x = el.offsetWidth / 2;
  let y = el.offsetHeight / 2;
  for (let box: Element | null = el; box instanceof HTMLElement && box !== stage;) {
    x += box.offsetLeft;
    y += box.offsetTop;
    box = box.offsetParent;
  }
  return { x, y };
}

/** Six loose pieces of one search fly in and become a single page. Scrolling moves them. */
export function OnePage() {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(
    () =>
      animate(root.current, () => {
        const el = root.current;
        const stage = el?.querySelector<HTMLElement>('[data-stage]');
        const page = el?.querySelector<HTMLElement>('[data-page]');
        if (!el || !stage || !page) return;
        const { gsap } = motion();
        const pieces = [...page.querySelectorAll<HTMLElement>('[data-piece]')];
        const media = gsap.matchMedia(el);

        media.add('(min-width: 768px)', () => {
          const side = () => (stage.offsetWidth - page.offsetWidth) / 2;
          const build = gsap.timeline({
            scrollTrigger: {
              trigger: el,
              start: 'top top',
              end: 'bottom bottom',
              scrub: 0.4,
              invalidateOnRefresh: true,
            },
          });
          // Three wait on the left and three on the right, then come home one at a time.
          pieces.forEach((piece, i) => {
            const wait = WAIT[Math.floor(i / 2)] ?? 0.5;
            build.from(
              piece,
              {
                x: () =>
                  (i % 2 ? stage.offsetWidth - side() / 2 : side() / 2) - middle(piece, stage).x,
                y: () => stage.offsetHeight * wait - middle(piece, stage).y,
                scale: () => Math.min(0.82, (side() * 0.86) / piece.offsetWidth),
                rotation: TILT[i] ?? 0,
                backgroundColor: '#fff',
                borderColor: 'rgba(20, 20, 20, 0.14)',
                boxShadow: '0 24px 44px -24px rgba(20, 20, 20, 0.35)',
                duration: 1,
                ease: 'power2.inOut',
              },
              i * 0.62,
            );
          });
          // Then the dashed page turns solid and Meera hops.
          build
            .from('[data-solid]', { autoAlpha: 0, duration: 0.4 })
            .from('[data-who]', { borderTopColor: 'transparent', duration: 0.4 }, '<')
            .from('[data-who] [data-folk]', { y: -16, duration: 0.5, ease: 'back.out(3)' }, '<')
            .to({}, { duration: 0.6 });
        });

        media.add('(max-width: 767px)', () => {
          pieces.forEach((piece, i) => {
            gsap.from(piece, {
              x: i % 2 ? 60 : -60,
              rotation: i % 2 ? 4 : -4,
              autoAlpha: 0,
              duration: 0.6,
              ease: 'back.out(1.4)',
              scrollTrigger: { trigger: piece, start: 'top 90%', once: true },
            });
          });
        });
      }),
    [],
  );

  return (
    <div ref={root} className={s.run}>
      <div className={s.stage} data-stage="">
        <RisingTitle as="h3" lines={['Your whole search, in one place.']} className={s.title} />
        <div
          className={s.page}
          data-page=""
          role="img"
          aria-label="One page holds the whole search: the need, the work, the time, the distance, saving the person and saying hello."
        >
          <span className={s.solid} data-solid="" />
          <div className={cx(s.piece, s.need)} data-piece="">
            <small>Say the need</small>
            <p>
              We need a <b>designer</b> for our booking screen.
            </p>
          </div>
          <div className={cx(s.piece, s.save)} data-piece="">
            <small>Save people</small>
            <Icon name="bookmark" solid />
          </div>
          <div className={s.who} data-who="">
            <Figure who="meera" />
            <b>Meera</b>
          </div>
          <div className={cx(s.piece, s.work)} data-piece="">
            <small>Open the work</small>
            <img src={inSky(product)} alt="" />
            <span>Booking screens for a clinic</span>
          </div>
          <div className={cx(s.piece, s.time)} data-piece="">
            <small>Check the time</small>
            <span className={s.week}>
              {HOURS.map((taken, i) => (
                <i key={i} className={cx(taken && s.taken)} />
              ))}
            </span>
            <b>4 hours a week</b>
          </div>
          <div className={cx(s.piece, s.far)} data-piece="">
            <small>See the distance</small>
            <span className={s.road}>
              <span>You</span>
              <i />
              <span>Meera</span>
            </span>
            <b>About 400 m away</b>
          </div>
          <div className={cx(s.piece, s.hello)} data-piece="">
            <small>Say hello</small>
            <p>Hi Meera, could you help with our booking screen?</p>
          </div>
        </div>
        <p className={cx(h.hand, s.note)}>An example</p>
      </div>
    </div>
  );
}
