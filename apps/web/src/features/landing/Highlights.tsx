import code from '@assets/art/code.svg?raw';
import design from '@assets/art/design.svg?raw';
import product from '@assets/art/product.svg?raw';
import write from '@assets/art/write.svg?raw';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cx } from '~/lib/cx';
import { Handwriting } from './Handwriting';
import { animate, motion, reducedMotion } from './motion';
import { RisingTitle } from './RisingTitle';
import { Head, inSky, type Member } from './team';
import h from './home.module.css';
import s from './highlights.module.css';

/** How long a panel stays open before the next one, until the visitor picks one. */
const STAY_MS = 6500;
/** Ignores a mouse that is only passing over a panel on its way elsewhere. */
const REST_MS = 120;

type Tone = 'c1' | 'c2' | 'c3' | 'c4' | 'grey';

const tone = (name: Tone) => ({ '--tone': `var(--${name})` }) as CSSProperties;

function Face({ who, on = 'c4' }: { who: Member; on?: Tone }) {
  return (
    <span className={cx(h.peek, s.face)} style={tone(on)}>
      <Head who={who} />
    </span>
  );
}

function Cursor({ name }: { name: string }) {
  return (
    <span className={s.cursor} data-cursor="">
      <svg viewBox="0 0 20 20">
        <path d="M2 2l15 6-6.5 2.5L8 17z" />
      </svg>
      <b>{name}</b>
    </span>
  );
}

function Meter({ label, value, share }: { label: string; value: string; share: string }) {
  return (
    <div className={s.meter}>
      <span>{label}</span>
      <b>{value}</b>
      <i>
        <u data-fill="" style={{ width: share }} />
      </i>
    </div>
  );
}

interface Panel {
  title: string;
  line: string;
  rows: readonly string[];
  tone: Tone;
  /** Who waits at the foot of the panel while it is closed. */
  guide: Member;
  /** The finished picture. `play` only replays how it got there. */
  scene: ReactNode;
  play: (loop: gsap.core.Timeline, all: (selector: string) => Element[]) => void;
}

const PANELS: readonly Panel[] = [
  {
    title: 'Say who you need',
    line: 'One plain sentence is enough to start.',
    rows: [
      'What the startup is about',
      'The kind of person',
      'The hours you need',
      'How near they should be',
    ],
    tone: 'c3',
    guide: 'you',
    scene: (
      <>
        <p className={s.ask}>
          We need a <b>designer</b> who can draw our first screens.
        </p>
        <div className={s.chips}>
          {['Design', '4 hours a week', 'Within 3 km'].map((chip) => (
            <span key={chip} data-chip="">
              {chip}
            </span>
          ))}
        </div>
        <Cursor name="You" />
      </>
    ),
    play: (loop, all) => {
      const cursor = all('[data-cursor]');
      loop
        .from(
          all('[data-chip]'),
          { scale: 0, duration: 0.5, ease: 'back.out(1.6)', stagger: 0.55 },
          0.6,
        )
        .from(cursor, { x: 140, y: 90, duration: 0.9, ease: 'power2.inOut' }, 0)
        .to(cursor, { x: 180, duration: 1.2, ease: 'power2.inOut' }, 0.9);
    },
  },
  {
    title: 'See what they have made',
    line: 'The work comes first, the profile after.',
    rows: [
      'Links to finished work',
      'Code, designs and writing',
      'What they did themselves',
      'In their own words',
    ],
    tone: 'c2',
    guide: 'meera',
    scene: (
      <>
        <div className={s.pages}>
          {[design, code, write, product].map((drawing, i) => (
            <span key={i} data-page="">
              <img src={inSky(drawing)} alt="" />
            </span>
          ))}
        </div>
        <div className={s.by}>
          <Face who="meera" />
          <span>
            <b>Meera</b>
            Booking screens for a clinic
          </span>
        </div>
        <Cursor name="Meera" />
      </>
    ),
    play: (loop, all) => {
      loop
        .from(
          all('[data-page]').slice(1),
          { yPercent: 110, rotation: 8, duration: 0.7, ease: 'power3.out', stagger: 1 },
          0.5,
        )
        .from(all('[data-cursor]'), { x: -130, y: 70, duration: 1.3, ease: 'power2.inOut' }, 0.2);
    },
  },
  {
    title: 'Time and distance stay clear',
    line: 'They are shown on their own, never mixed into one score.',
    rows: [
      'Hours a week they can give',
      'A rough distance',
      'Never an address',
      'You choose what matters',
    ],
    tone: 'c4',
    guide: 'dev',
    scene: (
      <>
        <Meter label="Time each week" value="4 hours" share="46%" />
        <Meter label="Distance" value="Within 3 km" share="62%" />
        <div className={s.faces}>
          {(
            [
              ['dev', 'c2'],
              ['nisha', 'grey'],
              ['sana', 'c3'],
              ['farhan', 'c1'],
            ] as const
          ).map(([who, on]) => (
            <span key={who} data-near="">
              <Face who={who} on={on} />
            </span>
          ))}
        </div>
      </>
    ),
    play: (loop, all) => {
      loop
        .from(
          all('[data-fill]'),
          {
            scaleX: 0.15,
            transformOrigin: 'left',
            duration: 1.2,
            ease: 'power2.inOut',
            stagger: 0.7,
          },
          0.3,
        )
        .from(
          all('[data-near]'),
          { scale: 0, duration: 0.5, ease: 'back.out(1.7)', stagger: 0.25 },
          0.8,
        );
    },
  },
  {
    title: 'Keep the people you like',
    line: 'Save someone now and decide later.',
    rows: [
      'Your own list of people',
      'Their work beside each name',
      'Only you can see it',
      'Remove anyone at any time',
    ],
    tone: 'grey',
    guide: 'riya',
    scene: (
      <ul className={s.list}>
        {(
          [
            ['dev', 'Dev', 'Built a booking page'],
            ['riya', 'Riya', 'Films product demos'],
            ['ishaan', 'Ishaan', 'Planned a budget app'],
          ] as const
        ).map(([who, name, made]) => (
          <li key={who} data-row="">
            <Face who={who} on="c3" />
            <span>
              <b>{name}</b>
              {made}
            </span>
            <em data-saved="">Saved</em>
          </li>
        ))}
      </ul>
    ),
    play: (loop, all) => {
      loop
        .from(
          all('[data-row]'),
          { x: 60, autoAlpha: 0, duration: 0.6, ease: 'power3.out', stagger: 0.5 },
          0.2,
        )
        .from(
          all('[data-saved]'),
          { scale: 0, duration: 0.4, ease: 'back.out(2)', stagger: 0.5 },
          0.9,
        );
    },
  },
  {
    title: 'Start with a hello',
    line: 'Talk about the work, then about working together.',
    rows: [
      'Ask about something they made',
      'They choose to answer',
      'Chat in one place',
      'Agree on a first small job',
    ],
    tone: 'c1',
    guide: 'sana',
    scene: (
      <div className={s.chat}>
        <p data-message="" className={s.mine}>
          Your clinic screens are so clear. Could you help with ours?
        </p>
        <p data-message="">
          <Face who="meera" />
          Thank you. What are you building?
        </p>
        <p data-message="" className={s.mine}>
          A refill reminder for pharmacies.
        </p>
        <p data-message="">
          <Face who="meera" />I like it. Are you free on Saturday?
        </p>
      </div>
    ),
    play: (loop, all) => {
      loop.from(
        all('[data-message]'),
        {
          scale: 0.4,
          autoAlpha: 0,
          transformOrigin: (i: number) => (i % 2 ? '0% 100%' : '100% 100%'),
          duration: 0.5,
          ease: 'back.out(1.5)',
          stagger: 1,
        },
        0.3,
      );
    },
  },
  {
    title: 'Be found for your work',
    line: 'If you can build, sell, draw or write, startups can find you too.',
    rows: [
      'Add past work with links',
      'Set the hours you can give',
      'Choose your character',
      'Say yes only when you want to',
    ],
    tone: 'c3',
    guide: 'nisha',
    scene: (
      <div className={s.found}>
        <span className={cx(h.peek, s.big)}>
          <Head who="nisha" />
        </span>
        <div className={s.slots}>
          {[code, design, write, product].map((drawing, i) => (
            <span key={i}>
              <span data-drop="">
                <img src={inSky(drawing)} alt="" />
              </span>
            </span>
          ))}
        </div>
        <Cursor name="Nisha" />
      </div>
    ),
    play: (loop, all) => {
      loop
        .from(
          all('[data-drop]'),
          {
            y: -60,
            scale: 0.5,
            autoAlpha: 0,
            duration: 0.55,
            ease: 'back.out(1.4)',
            stagger: 0.7,
          },
          0.5,
        )
        .from(all('[data-cursor]'), { x: -160, y: -40, duration: 2.6, ease: 'power2.inOut' }, 0.3);
    },
  },
];

/**
 * Six panels in a row, one open at a time. It moves on by itself until the visitor picks a panel,
 * by clicking it or by resting the mouse on it.
 */
export function Highlights() {
  const root = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(0);
  const [picked, setPicked] = useState(false);
  const [seen, setSeen] = useState(false);
  const resting = useRef(0);

  const pick = (i: number) => {
    setPicked(true);
    setOpen(i);
  };
  const enter = (e: PointerEvent, i: number) => {
    if (e.pointerType !== 'mouse' || !window.matchMedia('(min-width: 900px)').matches) return;
    resting.current = window.setTimeout(() => {
      pick(i);
    }, REST_MS);
  };
  const leave = () => {
    window.clearTimeout(resting.current);
  };
  useEffect(() => leave, []);

  useEffect(() => {
    if (!root.current) return;
    const eye = new IntersectionObserver(
      ([entry]) => {
        setSeen(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.25 },
    );
    eye.observe(root.current);
    return () => {
      eye.disconnect();
    };
  }, []);

  useEffect(() => {
    if (picked || !seen || reducedMotion()) return;
    const timer = window.setTimeout(() => {
      setOpen((open + 1) % PANELS.length);
    }, STAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, picked, seen]);

  // Only the open panel plays its scene, and only while it is on screen.
  useLayoutEffect(() => {
    const panel = root.current?.querySelectorAll('[data-panel]')[open];
    if (!panel) return;
    let eye: IntersectionObserver | undefined;
    const stop = animate(panel, () => {
      const loop = motion().gsap.timeline({ paused: true, repeat: -1, repeatDelay: 2.6 });
      PANELS[open]?.play(loop, (selector) => [...panel.querySelectorAll(selector)]);
      eye = new IntersectionObserver(
        ([entry]) => {
          loop.paused(!entry?.isIntersecting);
        },
        { rootMargin: '10%' },
      );
      eye.observe(panel);
    });
    return () => {
      eye?.disconnect();
      stop();
    };
  }, [open]);

  return (
    <section
      id="highlights"
      ref={root}
      className={cx(h.home, h.section)}
      aria-labelledby="highlights-title"
    >
      <header className={s.top}>
        <Handwriting>How it helps</Handwriting>
        <RisingTitle id="highlights-title" lines={['Everything around', 'the first hello.']} />
      </header>
      <div className={s.row}>
        {PANELS.map((panel, i) => (
          <article
            key={panel.title}
            data-panel=""
            className={cx(s.panel, open === i && s.open)}
            style={tone(panel.tone)}
            onPointerEnter={(e) => {
              enter(e, i);
            }}
            onPointerLeave={leave}
          >
            <h3>
              <button
                type="button"
                aria-expanded={open === i}
                onClick={() => {
                  pick(i);
                }}
              >
                {panel.title}
              </button>
            </h3>
            <span className={cx(h.peek, s.guide)} aria-hidden="true">
              <Head who={panel.guide} />
            </span>
            <div className={s.body}>
              <div className={s.text}>
                <p>{panel.line}</p>
                <ul>
                  {panel.rows.map((row) => (
                    <li key={row}>{row}</li>
                  ))}
                </ul>
              </div>
              <div className={s.scene} aria-hidden="true">
                <div className={s.screen}>{panel.scene}</div>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
