import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { motion, reducedMotion } from './motion';

/**
 * The page glides after the mouse wheel and to the sections its links point at. Touch keeps the
 * phone's own scrolling, and people who prefer less motion get plain jumps. Returns the cleanup.
 */
export function glide(): () => void {
  if (reducedMotion()) return () => undefined;
  const { gsap, ScrollTrigger } = motion();
  const lenis = new Lenis({ lerp: 0.11, anchors: true });
  // One clock for both, so the scenes never lag a frame behind the scroll.
  lenis.on('scroll', () => {
    ScrollTrigger.update();
  });
  const tick = (seconds: number) => {
    lenis.raf(seconds * 1000);
  };
  gsap.ticker.add(tick);
  return () => {
    gsap.ticker.remove(tick);
    lenis.destroy();
  };
}
