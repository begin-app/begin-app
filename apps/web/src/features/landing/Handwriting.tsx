import { useLayoutEffect, useRef } from 'react';
import { alreadySeen, animate, motion } from './motion';
import h from './home.module.css';

/** The handwritten label above a heading, written from left to right as it scrolls into view. */
export function Handwriting({ children }: { children: string }) {
  const root = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(
    () =>
      animate(root.current, () => {
        if (alreadySeen(root.current)) return;
        motion().gsap.fromTo(
          root.current,
          { clipPath: 'inset(-20% 100% -20% 0%)' },
          {
            clipPath: 'inset(-20% -5% -20% 0%)',
            duration: 0.7,
            ease: 'power2.inOut',
            scrollTrigger: { trigger: root.current, start: 'top 90%', once: true },
          },
        );
      }),
    [],
  );

  return (
    <p ref={root} className={h.hand}>
      {children}
    </p>
  );
}
