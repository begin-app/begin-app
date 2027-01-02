/**
 * Motion system for the landing page (DESIGN.md §4). GSAP + ScrollTrigger drive everything
 * scroll-linked or sequenced; hovers and small UI use CSS. Everything here is browser-only and is
 * called from effects, never during render.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

export const EASE_OUT = 'power3.out';
export const EASE_POP = 'back.out(1.8)';

let ready = false;

/** Registers ScrollTrigger once and makes animations follow real time (no lag smoothing). */
export function motion(): { gsap: typeof gsap; ScrollTrigger: typeof ScrollTrigger } {
  if (!ready) {
    gsap.registerPlugin(ScrollTrigger);
    gsap.ticker.lagSmoothing(0);
    ready = true;
  }
  return { gsap, ScrollTrigger };
}

export function reducedMotion(): boolean {
  return (
    typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Whether the visitor has already been shown `el`: the page arrives drawn from the server, so after
 * a reload further down a heading is on screen before its animation is ready. Hiding it then, only
 * to bring it back, would look like a blink.
 */
export function alreadySeen(el: Element | null): boolean {
  return el !== null && el.getBoundingClientRect().top < window.innerHeight;
}

// ---- Walking (DESIGN.md §3.3): legs follow distance travelled, never time.

export const STRIDE_PX = 22; // one radian of leg swing per 22 px travelled
export const LEG_DEG = 24;
export const BOB = 3;
const SETTLE_AFTER_MS = 140;
const SETTLE_S = 0.3;

/** Leg angle and body lift for a given distance travelled. */
export function gait(distance: number): { leg: number; bob: number } {
  const phase = distance / STRIDE_PX;
  return { leg: LEG_DEG * Math.sin(phase), bob: -BOB * Math.abs(Math.sin(phase)) };
}

const settleTimers = new WeakMap<Element, number>();
const settling = new WeakMap<Element, gsap.core.Tween>();

/**
 * One leg's pose, which GSAP can tween like any object. It is written as a CSS transform so the
 * leg turns about the hip set in the drawing (see rig.ts). GSAP's own SVG transforms measure the
 * origin from the leg's bounding box instead, which swings the leg away from the body.
 */
class LegPose {
  #angle = 0;
  #stretch = 1;
  constructor(private readonly leg: SVGElement) {}

  get rotation() {
    return this.#angle;
  }
  set rotation(deg: number) {
    this.#angle = deg;
    this.write();
  }

  get scaleY() {
    return this.#stretch;
  }
  set scaleY(k: number) {
    this.#stretch = k;
    this.write();
  }

  private write() {
    this.leg.style.transform = `rotate(${this.#angle.toFixed(2)}deg) scaleY(${this.#stretch.toFixed(3)})`;
  }
}

const poses = new WeakMap<Element, LegPose>();

/** The pose of a `data-part="leg-l"` or `"leg-r"` group; always the same object for one leg. */
export function legPose(leg: Element): LegPose {
  let pose = poses.get(leg);
  if (!pose) {
    pose = new LegPose(leg as SVGElement);
    poses.set(leg, pose);
  }
  return pose;
}

/**
 * Moves a character's legs for the distance it has travelled. Call every frame of a movement
 * tween with the running distance (e.g. its x); 140 ms after the last call the legs ease back.
 */
export function stride(el: Element | null, distance: number): void {
  if (!el) return;
  const legL = el.querySelector('[data-part="leg-l"]');
  const legR = el.querySelector('[data-part="leg-r"]');
  const upper = el.querySelector('[data-part="upper"]');
  if (!legL || !legR || !upper) return;
  const { leg, bob } = gait(distance);
  const legs = [legPose(legL), legPose(legR)] as const;
  settling.get(el)?.kill();
  legs[0].rotation = leg;
  legs[1].rotation = -leg;
  gsap.set(upper, { y: bob });
  window.clearTimeout(settleTimers.get(el));
  settleTimers.set(
    el,
    window.setTimeout(() => {
      settling.set(el, gsap.to(legs, { rotation: 0, duration: SETTLE_S, ease: EASE_OUT }));
      gsap.to(upper, { y: 0, duration: SETTLE_S, ease: EASE_OUT });
    }, SETTLE_AFTER_MS),
  );
}

// ---- Eyes follow the cursor: one shared listener for every visible character.

export const PUPIL_REACH = 2.4;

/** Pupil offset in drawing units toward a pointer `dx`, `dy` px away (vertical × 0.8). */
export function pupilToward(dx: number, dy: number): { x: number; y: number } {
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return { x: 0, y: 0 };
  const reach = PUPIL_REACH * Math.min(1, dist / 160);
  return { x: (dx / dist) * reach, y: (dy / dist) * reach * 0.8 };
}

let eyeUsers = 0;
let eyeFrame = 0;
let pointer: { x: number; y: number } | null = null;

function moveEyes() {
  eyeFrame = 0;
  if (!pointer) return;
  const vh = window.innerHeight;
  for (const svg of document.querySelectorAll<SVGSVGElement>('svg[data-folk]:not([data-still])')) {
    const r = svg.getBoundingClientRect();
    if (r.bottom < 0 || r.top > vh || r.width === 0) continue;
    const o = pupilToward(pointer.x - (r.left + r.width / 2), pointer.y - (r.top + r.height * 0.4));
    gsap.to(svg.querySelectorAll('[data-part="pupil"]'), {
      x: o.x,
      y: o.y,
      duration: 0.14,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  }
}

function onPointer(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  pointer = { x: e.clientX, y: e.clientY };
  eyeFrame ||= requestAnimationFrame(moveEyes);
}

/** Starts the shared eye follower; returns a function that stops this user's share of it. */
export function followEyes(): () => void {
  if (reducedMotion()) return () => undefined;
  if (eyeUsers === 0) window.addEventListener('pointermove', onPointer, { passive: true });
  eyeUsers += 1;
  return () => {
    eyeUsers -= 1;
    if (eyeUsers === 0) {
      window.removeEventListener('pointermove', onPointer);
      cancelAnimationFrame(eyeFrame);
      eyeFrame = 0;
      pointer = null;
    }
  };
}

/**
 * Runs `build` inside a GSAP context scoped to `scope`, unless reduced motion is on, and returns
 * the cleanup that reverts every tween and ScrollTrigger it made.
 */
export function animate(scope: Element | null, build: () => void): () => void {
  if (!scope || reducedMotion()) return () => undefined;
  const ctx = motion().gsap.context(build, scope);
  return () => {
    ctx.revert();
  };
}
