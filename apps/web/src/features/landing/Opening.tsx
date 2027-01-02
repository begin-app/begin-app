import code from '@assets/art/code.svg?raw';
import design from '@assets/art/design.svg?raw';
import product from '@assets/art/product.svg?raw';
import write from '@assets/art/write.svg?raw';
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { Link } from 'react-router';
import { cx } from '~/lib/cx';
import { CAST } from './cast';
import { animate, motion, reducedMotion, stride } from './motion';
import { BODY, Figure, Head, inSky, MIDDLE, type Member } from './team';
import h from './home.module.css';
import s from './opening.module.css';

interface Person {
  who: Member;
  role: string;
  made: string;
}

interface Place extends Person {
  tone: 'c1' | 'c2' | 'c3' | 'grey';
  /** Panel height, as a share of the row. */
  tall: number;
  /** Where this person ends up in the ring, in degrees from the top. None: the middle. */
  seat?: number;
}

/** The startup, left to right. */
const TEAM: readonly Place[] = [
  {
    who: 'meera',
    role: 'Designer',
    made: 'Drew a clinic’s booking screens',
    tone: 'c3',
    tall: 74,
    seat: 225,
  },
  {
    who: 'dev',
    role: 'Developer',
    made: 'Built a booking page that is live',
    tone: 'grey',
    tall: 86,
    seat: 315,
  },
  { who: 'you', role: 'You', made: 'Have the idea', tone: 'c1', tall: 100 },
  {
    who: 'nisha',
    role: 'Marketer',
    made: 'Filled a makers market in a weekend',
    tone: 'c2',
    tall: 90,
    seat: 45,
  },
  {
    who: 'farhan',
    role: 'Finance',
    made: 'Runs the numbers for a tea shop',
    tone: 'c3',
    tall: 70,
    seat: 135,
  },
];

/** The panel that starts empty. */
const GAP = 3;

/** People who try the empty place. Whoever is there when you scroll on stays. */
const GUESTS: readonly Person[] = [
  { who: 'nisha', role: 'Marketer', made: 'Filled a makers market in a weekend' },
  { who: 'sana', role: 'Writer', made: 'Rewrote a budget app’s first page' },
  { who: 'ishaan', role: 'Planner', made: 'Planned the launch of a repair shop' },
];

const NOBODY = { role: 'Who is missing?', made: 'Point here to meet someone' };

/** What people make, between them in the ring. */
const WORK = [
  { art: product, at: 0 },
  { art: code, at: 90 },
  { art: write, at: 180 },
  { art: design, at: 270 },
].map(({ art, at }) => ({
  at,
  src: inSky(art),
}));

const SENTENCE =
  'Begin helps early-stage startups find the people they need. You see what someone has made before you ever say hello.';

/** The two parts play as one scene from this width; narrower, they follow each other. */
const WIDE = '(min-width: 768px)';
const STAYS_MS = 2800;
const EMPTY_MS = 2300;
const ORBIT = 1.03; // ring radius, in middle circles
const PLANET = 0.62; // size of a circle on the ring, in middle circles

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Slow, fast, slow (GSAP's power2.inOut). */
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const px = (n: number) => `${n.toFixed(2)}px`;

const neverChanges = () => () => undefined;

interface Guest {
  n: number;
  here: boolean;
}

const nextGuest = (n: number) => (n + 1) % GUESTS.length;

/**
 * "Your startup is one person short." and "What is Begin", played as one scene. The team stands in
 * tall panels with one place empty, and people walk in to try it. Scrolling brings the missing
 * person in, and the same panels draw together into the ring of the next part.
 */
export function Opening() {
  const root = useRef<HTMLDivElement>(null);
  const still = useSyncExternalStore(neverChanges, reducedMotion, () => false);
  const [guest, setGuest] = useState<Guest>({ n: 0, here: false });
  const held = useRef(false); // the visitor pointed at the place or scrolled on: nobody leaves now
  const here = still || guest.here;
  const person = here ? GUESTS[guest.n] : undefined;

  // Someone new tries the empty place every few seconds.
  useEffect(() => {
    if (still) return;
    const timer = window.setTimeout(
      () => {
        if (held.current) return;
        setGuest((g) => ({ ...g, here: !g.here }));
      },
      guest.here ? STAYS_MS : EMPTY_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [guest, still]);

  /** Brings someone in; with `swap`, whoever is there makes room for the next person. */
  const meet = (swap: boolean) => {
    held.current = true;
    setGuest((g) =>
      swap && (still || g.here) ? { n: nextGuest(g.n), here: true } : { ...g, here: true },
    );
  };

  // They walk in from the right and out to the left, with moving legs.
  const before = useRef(guest);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = guest;
    return animate(root.current, () => {
      const { gsap } = motion();
      const folk = [...(root.current?.querySelectorAll<HTMLElement>('[data-guest]') ?? [])];
      const off = (folk[0]?.parentElement?.offsetWidth ?? 0) * 1.7;
      const stays = was.here && guest.here && was.n === guest.n;
      folk.forEach((el, i) => {
        gsap.set(el, { x: stays && i === guest.n ? 0 : off });
      });
      const walk = (i: number, from: number, to: number, done?: () => void) => {
        const el = folk[i];
        if (!el) return;
        const at = { x: from };
        gsap.to(at, {
          x: to,
          duration: 0.8,
          ease: 'power1.inOut',
          onUpdate: () => {
            gsap.set(el, { x: at.x });
            stride(el, at.x);
          },
          onComplete: done,
        });
      };
      if (was.here && !stays) {
        walk(was.n, 0, -off, () => {
          // The place is empty again: the next person gets ready.
          if (!guest.here) setGuest((g) => (g.here ? g : { n: nextGuest(g.n), here: false }));
        });
      }
      if (guest.here && !stays) walk(guest.n, off, 0);
    });
  }, [guest]);

  // One scene on wide screens, from the team (0) to the ring (1).
  useLayoutEffect(
    () =>
      animate(root.current, () => {
        const el = root.current;
        if (!el) return;
        motion()
          .gsap.matchMedia()
          .add(WIDE, () =>
            playScene(el, () => {
              if (held.current) return;
              held.current = true;
              setGuest((g) => ({ ...g, here: true }));
            }),
          );
      }),
    [],
  );

  return (
    <div ref={root} className={cx(h.home, s.opening)}>
      <div className={s.pin} data-pin="">
        <section className={s.hero} aria-labelledby="hero-title">
          <div className={s.copy} data-copy="">
            <h1 id="hero-title" className={cx(h.title, s.title)}>
              Your startup is one person short.
            </h1>
            <div className={s.lead}>
              <p>
                Begin helps early-stage startups find capable people nearby, through the work they
                have already done.
              </p>
              <Link className={h.pill} to="/signup">
                Find your people
              </Link>
            </div>
          </div>
          <div className={s.row} data-row="">
            {TEAM.map((place, i) => {
              const gap = i === GAP;
              const label = gap ? (person ?? NOBODY) : place;
              return (
                <div
                  key={place.who}
                  className={cx(s.slot, (i === 0 || i === TEAM.length - 1) && s.outer)}
                  style={
                    { '--tall': place.tall, '--from-middle': Math.abs(i - 2) } as CSSProperties
                  }
                >
                  <div data-box="" className={cx(s.box, gap && s.gap, gap && here && s.full)}>
                    <div
                      className={s.fill}
                      style={{ '--tone': `var(--${place.tone})` } as CSSProperties}
                    >
                      <p className={s.label} data-label="">
                        <b>{label.role}</b>
                        <span>{label.made}</span>
                      </p>
                      {gap && (
                        <svg className={s.ghost} viewBox="0 0 80 120" aria-hidden="true">
                          <path d="M10 100V40a30 30 0 0 1 60 0v60zM30 100v17M50 100v17" />
                        </svg>
                      )}
                      {(gap ? GUESTS : [place]).map(({ who }, n) => (
                        <span
                          key={who}
                          className={s.stand}
                          data-stand={who}
                          style={{ '--middle': MIDDLE[who] } as CSSProperties}
                          aria-hidden="true"
                        >
                          <span
                            className={cx(s.folk, gap && s.guest, gap && n === guest.n && s.turn)}
                            data-guest={gap ? '' : undefined}
                          >
                            <Figure who={who} />
                          </span>
                        </span>
                      ))}
                      {gap && (
                        <button
                          type="button"
                          className={s.touch}
                          aria-label={
                            person
                              ? `${CAST[person.who].name}, ${person.role}. ${person.made}. Meet someone else`
                              : 'Meet someone for the empty place'
                          }
                          onPointerEnter={(e) => {
                            if (e.pointerType === 'mouse') meet(false);
                          }}
                          onClick={() => {
                            meet(true);
                          }}
                        />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className={s.intro} aria-labelledby="what-title">
          <p className={cx(h.hand, s.hand)} data-hand="">
            What is Begin
          </p>
          <h2 id="what-title" className={cx(h.statement, s.statement)} aria-label={SENTENCE}>
            {SENTENCE.split(' ').map((word, i) => (
              <Fragment key={i}>
                {i > 0 && ' '}
                <span className={h.mask} aria-hidden="true">
                  <span data-rise="">{word}</span>
                </span>
              </Fragment>
            ))}
          </h2>
          <div className={s.system} aria-hidden="true">
            <div className={s.middle} data-middle="" />
            <div className={cx(h.peek, s.middle, s.core)}>
              <Head who="you" />
            </div>
            {TEAM.map(
              ({ who, seat, tone }) =>
                seat !== undefined && (
                  <span
                    key={who}
                    className={cx(s.seat, s.seated)}
                    style={{ '--a': `${String(seat)}deg` } as CSSProperties}
                  >
                    <span
                      className={cx(h.peek, s.planet, s.round)}
                      style={{ '--tone': `var(--${tone})` } as CSSProperties}
                    >
                      <Head who={who} />
                    </span>
                  </span>
                ),
            )}
            {WORK.map(({ at, src }) => (
              <span
                key={at}
                data-work=""
                className={s.seat}
                style={{ '--a': `${String(at)}deg` } as CSSProperties}
              >
                <span className={s.planet} style={{ '--tone': 'var(--c4)' } as CSSProperties}>
                  <img src={src} alt="" width={60} height={50} />
                </span>
              </span>
            ))}
          </div>
          <p className={s.note} data-note="">
            A designer, a developer, someone who can sell. They live closer than you think, and
            Begin brings them around your idea.
          </p>
        </section>
      </div>
    </div>
  );
}

interface Slot {
  box: HTMLElement;
  label: HTMLElement | null;
  stands: HTMLElement[];
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height of the character standing in the panel. */
  tall: number;
}

/**
 * Plays the scene by scroll: the panels shrink and move into the ring, then the ring turns slowly.
 * `onLeave` runs once the visitor scrolls on. Returns the cleanup.
 */
function playScene(el: HTMLElement, onLeave: () => void): () => void {
  const { gsap } = motion();
  const all = (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)];
  const one = (selector: string) => {
    const found = el.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`The opening has no ${selector}`);
    return found;
  };
  const live = s.live ?? 'live';
  el.classList.add(live);
  const pin = one('[data-pin]');
  const copy = one('[data-copy]');
  const row = one('[data-row]');
  const middle = one('[data-middle]');
  const works = all('[data-work]');
  const boxes = all('[data-box]');

  let core = 0; // size of the middle circle, and its centre
  let cx0 = 0;
  let cy0 = 0;
  let screen = 1;
  let slots: Slot[] = [];

  const clear = () => {
    for (const node of [...boxes, ...works, ...all('[data-label]'), copy]) {
      node.removeAttribute('style');
    }
    for (const stand of all('[data-stand]')) {
      for (const name of ['height', 'top', '--body']) stand.style.removeProperty(name);
    }
    works.forEach((work, i) => {
      work.style.setProperty('--a', `${String(WORK[i]?.at ?? 0)}deg`);
    });
  };

  const measure = () => {
    clear();
    const base = pin.getBoundingClientRect();
    const r = middle.getBoundingClientRect();
    core = r.width;
    cx0 = r.left - base.left + core / 2;
    cy0 = r.top - base.top + core / 2;
    screen = window.innerHeight;
    slots = boxes.map((box) => {
      const slot = box.parentElement ?? box;
      const stands = [...box.querySelectorAll<HTMLElement>('[data-stand]')];
      return {
        box,
        label: box.querySelector<HTMLElement>('[data-label]'),
        stands,
        x: row.offsetLeft + slot.offsetLeft,
        y: row.offsetTop + slot.offsetTop,
        w: slot.offsetWidth,
        h: slot.offsetHeight,
        tall: stands[0]?.offsetHeight ?? 0,
      };
    });
  };

  const words = gsap
    .timeline({ paused: true })
    .from(all('[data-rise]'), {
      yPercent: 115,
      duration: 0.8,
      ease: 'power4.out',
      stagger: 0.02,
    })
    .fromTo(
      one('[data-hand]'),
      { clipPath: 'inset(-20% 100% -20% 0%)' },
      { clipPath: 'inset(-20% -5% -20% 0%)', duration: 0.7, ease: 'power2.inOut' },
      0,
    );
  const note = gsap.from(one('[data-note]'), {
    clipPath: 'inset(0% 0% 100% 0%)',
    y: 16,
    duration: 0.7,
    ease: 'power3.out',
    paused: true,
  });
  /** Plays forwards, or backwards a little faster. */
  const show = (what: gsap.core.Animation, on: boolean, back: number) => {
    if (on) what.timeScale(1).play();
    else what.timeScale(back).reverse();
  };

  let p = 0;
  let turn = 0;
  let told = false;
  let noted = false;

  const place = () => {
    slots.forEach((slot, i) => {
      const seat = TEAM[i]?.seat;
      const t = ease(clamp01((p - Math.abs(i - 2) * 0.05) / 0.9));
      const angle = (((seat ?? 0) + turn) * Math.PI) / 180;
      const size = seat === undefined ? core : core * PLANET;
      const far = seat === undefined ? 0 : core * ORBIT;
      const w = mix(slot.w, size, t);
      const height = mix(slot.h, size, t);
      const x = mix(slot.x + slot.w / 2, cx0 + Math.sin(angle) * far, t) - w / 2;
      const y = mix(slot.y + slot.h / 2, cy0 - Math.cos(angle) * far, t) - height / 2;
      Object.assign(slot.box.style, {
        width: px(w),
        height: px(height),
        transform: `translate(${px(x - slot.x)}, ${px(y - slot.y)})`,
        borderRadius: px(mix(12, size / 2, t)),
      });
      const tall = mix(slot.tall, size * 1.48, t);
      const top = mix(slot.h - slot.tall, size * 0.11, t);
      for (const stand of slot.stands) {
        const who = stand.dataset.stand as Member;
        stand.style.height = px(tall);
        stand.style.top = px(top);
        stand.style.setProperty('--body', mix(MIDDLE[who], BODY[who], t).toFixed(4));
      }
      if (slot.label) slot.label.style.opacity = String(clamp01(1 - p * 5));
    });
    works.forEach((work, i) => {
      const angle = (((WORK[i]?.at ?? 0) + turn) * Math.PI) / 180;
      const t = clamp01((p - 0.72 - i * 0.03) / 0.19);
      const x = px(Math.sin(angle) * core * ORBIT);
      const y = px(-Math.cos(angle) * core * ORBIT);
      work.style.transform = `translate(${x}, ${y}) scale(${(1 - (1 - t) ** 3).toFixed(4)})`;
    });
    copy.style.transform = `translateY(${px(-p * screen * 0.95)})`;
  };

  const tick = (_time: number, ms: number) => {
    const top = el.getBoundingClientRect().top;
    if (top < -el.offsetHeight) return;
    const want = clamp01(-top / (screen * 0.95));
    const next = Math.abs(want - p) < 0.0005 ? want : p + (want - p) * Math.min(1, ms / 90);
    if (next === p && p === 0) return;
    p = next;
    if (p > 0.97) turn = (turn + (ms / 40_000) * 360) % 360;
    if (p > 0.12) onLeave();
    if (p > 0.5 !== told) {
      told = !told;
      show(words, told, 2);
    }
    if (p > 0.86 !== noted) {
      noted = !noted;
      show(note, noted, 3);
    }
    place();
  };
  const again = () => {
    measure();
    place();
  };

  let over = false;
  again();
  void document.fonts.ready.then(() => {
    if (!over) again();
  });
  gsap.ticker.add(tick);
  window.addEventListener('resize', again);

  return () => {
    over = true;
    gsap.ticker.remove(tick);
    window.removeEventListener('resize', again);
    el.classList.remove(live);
    clear();
  };
}
