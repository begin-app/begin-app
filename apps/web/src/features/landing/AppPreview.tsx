import product from '@assets/art/product.svg?raw';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cx } from '~/lib/cx';
import { Icon, type IconName } from './icons';
import { animate, motion, reducedMotion } from './motion';
import { RisingTitle } from './RisingTitle';
import { inSky, Portrait, type Member } from './team';
import h from './home.module.css';
import s from './app-preview.module.css';

interface Post {
  who: Member;
  name: string;
  /** Someone asking for help, rather than sharing a thought. */
  ask?: boolean;
  title: string;
  note: string;
  drawing?: string;
}

/** An example of the signed-in Today page. */
const POSTS: readonly [Post, ...Post[]] = [
  {
    who: 'kabir',
    name: 'City Clinic',
    ask: true,
    title: 'Help us draw our booking screen',
    note: '4 h a week. Needs UI design.',
  },
  {
    who: 'meera',
    name: 'Meera',
    title: 'I redrew a clinic’s booking screen this week.',
    note: 'Shared a thought',
    drawing: inSky(product),
  },
  {
    who: 'dev',
    name: 'Tea Shop',
    ask: true,
    title: 'Someone to set up our online orders',
    note: '6 h a week. Needs web development.',
  },
  {
    who: 'isha',
    name: 'Isha',
    title: 'My poster set for the book fair is finished.',
    note: 'Shared a thought',
  },
];

const DAY: readonly { icon: IconName; title: string; text: string; hot?: boolean }[] = [
  { icon: 'requests', title: 'Requests', text: '2 waiting', hot: true },
  { icon: 'messages', title: 'Messages', text: '1 new', hot: true },
  { icon: 'calls', title: 'Open calls', text: '5 looking for help' },
];

const MEET: readonly { who: Member; name: string; line: string }[] = [
  { who: 'meera', name: 'Meera', line: 'Product designer' },
  { who: 'dev', name: 'Dev', line: 'Web developer' },
  { who: 'sana', name: 'Sana', line: 'Writer' },
];

const DOCK: readonly IconName[] = [
  'home',
  'calls',
  'people',
  'ventures',
  'requests',
  'messages',
  'bell',
];

const SQUARES = 80; // 16 across and 5 down on wide screens, 8 across on phones
const BEAT_MS = 2800;

/** The post for a moment in time; the four posts come round again and again. */
export function postAt(at: number): Post {
  const n = POSTS.length;
  return POSTS[((at % n) + n) % n] ?? POSTS[0];
}

/** Goes up by one every few seconds while the section is on screen. */
function useBeat(box: RefObject<HTMLElement | null>): number {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || reducedMotion()) return;
    let seen = false;
    const io = new IntersectionObserver(([entry]) => {
      seen = Boolean(entry?.isIntersecting);
    });
    io.observe(el);
    const timer = window.setInterval(() => {
      if (seen && !document.hidden) setBeat((b) => b + 1);
    }, BEAT_MS);
    return () => {
      io.disconnect();
      window.clearInterval(timer);
    };
  }, [box]);
  return beat;
}

/**
 * The answer: blue squares clear away and a picture of the app rises. Its cards land one by one,
 * and then it stays busy: new posts arrive, people are greeted, and it leans toward the cursor.
 */
export function AppPreview() {
  const root = useRef<HTMLElement>(null);
  const beat = useBeat(root);

  useLayoutEffect(() => {
    const el = root.current;
    const room = el?.querySelector<HTMLElement>('[data-app]');
    const app = el?.querySelector<HTMLElement>('[data-tilt]');
    if (!el || !room || !app) return;
    let lean: ((e: PointerEvent) => void) | undefined;
    const undo = animate(el, () => {
      const { gsap } = motion();
      gsap.set('[data-square]', { autoAlpha: 1 });
      gsap.to('[data-square]', {
        autoAlpha: 0,
        ease: 'none',
        stagger: { amount: 1, from: 'random', grid: [5, 16] },
        duration: 0.25,
        scrollTrigger: { trigger: el, start: 'top 75%', end: 'top 5%', scrub: true },
      });
      gsap.from(room, {
        scale: 0.8,
        y: 90,
        ease: 'none',
        scrollTrigger: { trigger: room, start: 'top bottom', end: 'top 30%', scrub: 0.3 },
      });
      gsap.from('[data-pop]', {
        y: 60,
        rotation: (i: number) => (i % 2 ? 3 : -3),
        autoAlpha: 0,
        duration: 0.7,
        ease: 'back.out(1.5)',
        stagger: 0.08,
        clearProps: 'transform',
        scrollTrigger: { trigger: room, start: 'top 60%', once: true },
      });
      if (!window.matchMedia('(hover: hover)').matches) return;
      const slow = { duration: 1.2, ease: 'power3.out' };
      const tiltX = gsap.quickTo(app, 'rotationX', slow);
      const tiltY = gsap.quickTo(app, 'rotationY', slow);
      lean = (e) => {
        tiltY((e.clientX / window.innerWidth - 0.5) * 10);
        tiltX((0.5 - e.clientY / window.innerHeight) * 8);
      };
      el.addEventListener('pointermove', lean);
    });
    return () => {
      if (lean) el.removeEventListener('pointermove', lean);
      undo();
    };
  }, []);

  // One person after another is said hello to, then the round starts again.
  const greeted = beat % (MEET.length + 1);

  return (
    <section
      ref={root}
      id="how-it-works"
      className={cx(h.home, h.section, s.preview)}
      aria-labelledby="preview-title"
    >
      <div className={s.squares} aria-hidden="true">
        {Array.from({ length: SQUARES }, (_, i) => (
          <i key={i} data-square="" />
        ))}
      </div>
      <RisingTitle id="preview-title" lines={['That is why', 'Begin exists.']} />
      <div className={s.room} data-app="">
        <div
          className={s.app}
          data-tilt=""
          role="img"
          aria-label="An example of the Today page in Begin: what is waiting for you, posts from people and ventures, and people to meet."
        >
          <div className={s.top}>
            <span className={s.word}>begin</span>
            <span className={s.search}>
              <Icon name="search" />
              Search people, ventures and asks
            </span>
            <span className={s.you}>
              You
              <Portrait who="you" size={32} />
            </span>
          </div>
          <div className={s.page}>
            <div className={s.hello} data-pop="">
              <b>Good morning</b>
              <span className={s.faces}>
                New here
                {MEET.map(({ who }) => (
                  <Portrait key={who} who={who} size={28} />
                ))}
              </span>
            </div>
            <div className={s.columns}>
              <div className={s.side}>
                <small data-pop="">Your day</small>
                {DAY.map(({ icon, title, text, hot }) => (
                  <div key={title} className={cx(s.card, s.day)} data-pop="">
                    {/* A new key starts the nudge again. */}
                    <span key={hot ? beat % 3 : 0} className={cx(s.tile, hot && s.hot)}>
                      <Icon name={icon} />
                    </span>
                    <span>
                      <strong>{title}</strong>
                      <small>{text}</small>
                    </span>
                  </div>
                ))}
                <small data-pop="">Your ventures</small>
                <div className={s.card} data-pop="">
                  <strong>City Clinic</strong>
                  <span className={s.stage}>
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <small>Next: a booking screen</small>
                </div>
              </div>
              <div className={s.feed}>
                <div className={s.composer} data-pop="">
                  <Portrait who="you" size={32} />
                  <span className={s.field}>What do you need help with?</span>
                  <span className={s.askButton}>Post an ask</span>
                </div>
                {/* The newest post is on top; each beat brings the next one in above the others. */}
                <div data-pop="">
                  {[beat, beat - 1, beat - 2].map((at) => (
                    <div key={at} className={cx(s.slot, beat > 0 && at === beat && s.arrive)}>
                      <div>
                        <PostCard post={postAt(at)} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className={s.rail}>
                <small data-pop="">Meet someone</small>
                {MEET.map(({ who, name, line }, i) => (
                  <div key={who} className={cx(s.card, s.person)} data-pop="">
                    <Portrait who={who} size={36} />
                    <span className={s.about}>
                      <strong>{name}</strong>
                      <small>{line}</small>
                    </span>
                    <span className={cx(s.button, i < greeted && s.sent)}>
                      {i < greeted ? 'Sent' : 'Hello'}
                    </span>
                  </div>
                ))}
                <small data-pop="">Open calls</small>
                <div className={s.card} data-pop="">
                  <strong>Poster for a fair</strong>
                  <small>Book Fair, 3 h a week</small>
                </div>
              </div>
            </div>
          </div>
          <div className={s.dock}>
            {DOCK.map((icon) => (
              <span key={icon} className={cx(icon === 'home' && s.on)}>
                <Icon name={icon} solid={icon === 'home'} />
                {icon === 'home' && 'Today'}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className={s.example}>An example. These people and their work are made up.</p>
    </section>
  );
}

function PostCard({ post }: { post: Post }) {
  return (
    <div className={cx(s.card, s.post)}>
      <div className={s.from}>
        <Portrait who={post.who} size={32} />
        <strong>{post.name}</strong>
        <span className={cx(s.kind, post.ask && s.ask)}>{post.ask ? 'Needs help' : 'Post'}</span>
      </div>
      <p>{post.title}</p>
      <div className={s.reply}>
        <small>{post.note}</small>
        {post.ask ? (
          <span className={s.button}>I can help</span>
        ) : (
          <span className={s.like}>
            <Icon name="heart" />
            Like
          </span>
        )}
      </div>
      {post.drawing && <img src={post.drawing} alt="" />}
    </div>
  );
}
