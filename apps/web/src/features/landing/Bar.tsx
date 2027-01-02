import mark from '@assets/brand/mark.svg';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { cx } from '~/lib/cx';
import h from './home.module.css';
import s from './bar.module.css';

const LINKS = [
  { href: '#steps', label: 'How it works' },
  { href: '#how-it-works', label: 'The app' },
  { href: '#questions', label: 'Questions' },
] as const;

/**
 * A full-width pill at the top of the page. Further down it shrinks, hides while you read on and
 * returns when you scroll up.
 */
export function Bar({ signedIn }: { signedIn: boolean }) {
  const [small, setSmall] = useState(false);
  const [away, setAway] = useState(false);
  const last = useRef(0);

  useEffect(() => {
    const read = () => {
      const y = window.scrollY;
      setSmall(y > 150);
      if (Math.abs(y - last.current) > 6) {
        setAway(y > Math.min(400, window.innerHeight * 0.4) && y > last.current);
      }
      last.current = y;
    };
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => {
      window.removeEventListener('scroll', read);
    };
  }, []);

  return (
    <header className={cx(h.home, s.wrap, small && s.small, away && s.away)}>
      <nav className={s.bar} aria-label="Main">
        <a className={s.logo} href="#top" aria-label="Begin, top of the page">
          <img src={mark} alt="" width={26} height={26} />
          begin
        </a>
        <ul className={s.links}>
          {LINKS.map(({ href, label }) => (
            <li key={href}>
              <a href={href}>{label}</a>
            </li>
          ))}
        </ul>
        <div className={s.side}>
          {signedIn ? (
            <Link className={cx(h.pill, s.join)} to="/app">
              Open Begin
            </Link>
          ) : (
            <>
              <Link className={s.login} to="/login">
                Log in
              </Link>
              <Link className={cx(h.pill, s.join)} to="/signup">
                Join Begin
              </Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
