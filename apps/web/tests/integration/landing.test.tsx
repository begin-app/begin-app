/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Landing } from '~/features/landing/Landing';

/**
 * The landing page's interactions, in jsdom. Scroll-linked motion is browser-only and is checked
 * in Playwright; here jsdom has no layout, so the page renders in its settled state and every
 * control must still work.
 */

function SignUpProbe() {
  const location = useLocation();
  return <p>Sign-up page {location.search}</p>;
}

function renderLanding(signedIn = false) {
  const router = createMemoryRouter([
    { path: '/', element: <Landing signedIn={signedIn} /> },
    { path: '/signup', element: <SignUpProbe /> },
    { path: '*', element: <p>Elsewhere</p> },
  ]);
  render(<RouterProvider router={router} />);
  return router;
}

/** Every IntersectionObserver the page makes, with the elements it watches, so tests can scroll. */
const watchers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];

/** Pretend the section with this id came into view. */
function scrollTo(id: string) {
  const target = document.getElementById(id);
  if (!target) throw new Error(id);
  act(() => {
    for (const { cb, els } of watchers) {
      if (!els.includes(target)) continue;
      cb(
        [{ target, isIntersecting: true, boundingClientRect: new DOMRect() }] as never,
        {} as IntersectionObserver,
      );
    }
  });
}

beforeEach(() => {
  watchers.length = 0;
  // jsdom has none of these; the page uses them for the badge, the panels and font loading.
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      els: Element[] = [];
      constructor(cb: IntersectionObserverCallback) {
        watchers.push({ cb, els: this.els });
      }
      observe(el: Element) {
        this.els.push(el);
      }
      disconnect() {
        this.els.length = 0;
      }
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  return () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

describe('landing page', () => {
  it('shows every beat, with its anchor for the nav', () => {
    renderLanding();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Your startup is one person short.' }),
    ).toBeInTheDocument();
    for (const id of [
      'lost',
      'how-it-works',
      'places',
      'highlights',
      'people',
      'steps',
      'questions',
    ]) {
      expect(document.getElementById(id), id).not.toBeNull();
    }
    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const [name, href] of [
      ['How it works', '#steps'],
      ['The app', '#how-it-works'],
      ['Questions', '#questions'],
    ] as const) {
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', href);
    }
    expect(within(nav).getByRole('link', { name: 'Join Begin' })).toHaveAttribute(
      'href',
      '/signup',
    );
    // The page has one fixed colour: no colour button.
    expect(within(nav).queryByRole('button')).toBeNull();
    // The opening, the band after the six places and the last card all lead to sign-up.
    const ways = screen.getAllByRole('link', { name: 'Find your people' });
    expect(ways.map((link) => link.getAttribute('href'))).toEqual([
      '/signup',
      '/signup',
      '/signup',
    ]);
    expect(screen.getByText('These are examples')).toBeInTheDocument();
  });

  it('offers Open Begin to someone signed in', () => {
    renderLanding(true);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Open Begin' })).toHaveAttribute('href', '/app');
    expect(within(nav).queryByRole('link', { name: 'Log in' })).toBeNull();
  });

  it('hides the top bar while you read on, and brings it back when you scroll up', () => {
    renderLanding();
    const bar = screen.getByRole('navigation', { name: 'Main' }).parentElement as HTMLElement;
    const scrollY = (y: number) => {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
      fireEvent.scroll(window);
    };
    expect(bar.className).not.toMatch(/small|away/);
    scrollY(900);
    expect(bar.className).toMatch(/small/);
    expect(bar.className).toMatch(/away/);
    scrollY(700);
    expect(bar.className).not.toMatch(/away/);
    scrollY(0);
    expect(bar.className).not.toMatch(/small|away/);
  });

  it('shows what founders hear when they ask around', () => {
    renderLanding();
    const asking = screen.getByRole('region', {
      name: 'Startups ask everywhere for one good person nearby',
    });
    expect(within(asking).getByText(/Startups keep/)).toBeInTheDocument();
    expect(within(asking).getByText(/person nearby/)).toBeInTheDocument();
    expect(asking.querySelectorAll('li')).toHaveLength(11);
  });

  it('keeps the app picture busy while it is on screen', () => {
    vi.useFakeTimers();
    try {
      renderLanding();
      const app = screen.getByRole('img', { name: /^An example of the Today page/ });
      const titles = () => [...app.querySelectorAll('p')].map((p) => p.textContent);
      const before = titles();
      expect(before).toHaveLength(3);
      expect(app).not.toHaveTextContent('Sent');

      // Off screen it rests.
      act(() => void vi.advanceTimersByTime(6000));
      expect(titles()).toEqual(before);

      // On screen a new post comes in on top, and someone is said hello to.
      scrollTo('how-it-works');
      act(() => void vi.advanceTimersByTime(2800));
      expect(titles()).toEqual([
        'I redrew a clinic’s booking screen this week.',
        ...before.slice(0, 2),
      ]);
      expect(app).toHaveTextContent('Sent');
    } finally {
      vi.useRealTimers();
    }
  });

  it('lists the six places people ask, then one page that replaces them', () => {
    renderLanding();
    const places = screen.getByRole('region', {
      name: 'Finding one person should not take six places.',
    });
    // The cards stay hidden until you scroll to them.
    expect(within(places).getAllByRole('listitem', { hidden: true })).toHaveLength(6);
    expect(
      within(places).getByRole('heading', { level: 3, name: 'Your whole search, in one place.' }),
    ).toBeInTheDocument();
    expect(
      within(places).getByRole('img', { name: /^One page holds the whole search/ }),
    ).toHaveTextContent('4 hours a week');
  });

  it('introduces one person after another for the empty place', async () => {
    const user = userEvent.setup();
    renderLanding();
    expect(screen.getByText('Who is missing?')).toBeInTheDocument();
    // Pointing at the place brings someone in; pressing it brings the next person.
    await user.hover(screen.getByRole('button', { name: 'Meet someone for the empty place' }));
    expect(screen.queryByText('Who is missing?')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: /^Nisha, Marketer\. .* Meet someone else$/ }),
    );
    expect(screen.getByText('Rewrote a budget app’s first page')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Sana, Writer\./ }));
    await user.click(screen.getByRole('button', { name: /^Ishaan, Planner\./ }));
    expect(screen.getByRole('button', { name: /^Nisha, Marketer\./ })).toBeInTheDocument();
  });

  it('opens one panel after another until you pick one', () => {
    vi.useFakeTimers();
    try {
      renderLanding();
      const row = screen.getByRole('region', { name: 'Everything around the first hello.' });
      const panels = within(row).getAllByRole('button');
      const open = () =>
        panels.filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.textContent);
      const wait = (ms: number) => {
        act(() => void vi.advanceTimersByTime(ms));
      };
      expect(panels).toHaveLength(6);

      // It waits until the section is on screen.
      wait(20_000);
      expect(open()).toEqual(['Say who you need']);
      scrollTo('highlights');
      wait(6500);
      expect(open()).toEqual(['See what they have made']);

      // Once you pick a panel it stays open.
      fireEvent.click(within(row).getByRole('button', { name: 'Start with a hello' }));
      expect(open()).toEqual(['Start with a hello']);
      wait(20_000);
      expect(open()).toEqual(['Start with a hello']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns one card at a time to show who made the work', async () => {
    const user = userEvent.setup();
    renderLanding();
    const people = screen.getByRole('region', { name: 'People you could meet.' });
    expect(within(people).getAllByRole('button')).toHaveLength(5);
    const dev = within(people).getByRole('button', {
      name: /water tank.* Made by Dev, developer, 10 hours a week, about 4 km away\.$/,
    });
    const riya = within(people).getByRole('button', { name: /Made by Riya, video maker/ });
    await user.click(dev);
    expect(dev).toHaveAttribute('aria-pressed', 'true');
    await user.click(riya);
    expect(dev).toHaveAttribute('aria-pressed', 'false');
    expect(riya).toHaveAttribute('aria-pressed', 'true');
    await user.click(riya);
    expect(riya).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps one answer open at a time', async () => {
    const user = userEvent.setup();
    renderLanding();
    const questions = screen.getByRole('region', { name: 'Questions people ask first.' });
    const all = within(questions).getAllByRole('button');
    expect(all).toHaveLength(8);
    const open = () =>
      all.filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.textContent);
    expect(open()).toEqual(['I run a startup. What do I get?']);

    const cost = within(questions).getByRole('button', { name: 'What does it cost?' });
    await user.click(cost);
    expect(open()).toEqual(['What does it cost?']);
    expect(document.getElementById(cost.getAttribute('aria-controls') ?? '')).toHaveTextContent(
      /^Begin is free while we are starting out/,
    );
    await user.click(cost);
    expect(open()).toEqual([]);
  });

  it('ends with the closing line, the begin letters and the last links', () => {
    renderLanding();
    const end = screen.getByRole('contentinfo');
    expect(
      within(end).getByRole('heading', { name: 'Find your people. Build your thing.' }),
    ).toBeInTheDocument();
    const letters = [...end.querySelectorAll('[data-letter]')].map((el) => el.textContent);
    expect(letters.join('')).toBe('begin');
    expect(within(end).queryByText('Start with one person.')).toBeNull();
    const links = within(screen.getByRole('navigation', { name: 'Footer' })).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['How it works', '#steps'],
      ['Show your work', '/signup'],
      ['Questions', '#questions'],
      ['Log in', '/login'],
    ]);
    expect(
      within(end).getByText('The people, startups and work on this page are examples.'),
    ).toBeInTheDocument();
  });
});
