import { Fragment, useLayoutEffect, useRef } from 'react';
import { cx } from '~/lib/cx';
import { alreadySeen, animate, motion } from './motion';
import h from './home.module.css';

/**
 * A heading whose words rise out of their line, once, as it scrolls into view. `size` is its type;
 * with `own` that comes from `className`.
 */
export function RisingTitle({
  id,
  lines,
  as: Tag = 'h2',
  size = 'title',
  className,
}: {
  id?: string;
  lines: readonly string[];
  as?: 'h2' | 'h3';
  size?: 'title' | 'statement' | 'own';
  className?: string | undefined;
}) {
  const root = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(
    () =>
      animate(root.current, () => {
        if (alreadySeen(root.current)) return;
        motion().gsap.from('[data-rise]', {
          yPercent: 115,
          duration: 1,
          ease: 'power4.out',
          stagger: 0.04,
          scrollTrigger: { trigger: root.current, start: 'top 88%', once: true },
        });
      }),
    [],
  );

  return (
    <Tag
      ref={root}
      id={id}
      className={cx(size !== 'own' && h[size], className)}
      aria-label={lines.join(' ')}
    >
      {lines.map((line) => (
        <span key={line} className={h.line} aria-hidden="true">
          {line.split(' ').map((word, i) => (
            <Fragment key={i}>
              {i > 0 && ' '}
              <span className={h.mask}>
                <span data-rise="">{word}</span>
              </span>
            </Fragment>
          ))}
        </span>
      ))}
    </Tag>
  );
}
