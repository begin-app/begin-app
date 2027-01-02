import '@fontsource-variable/caveat';
import { useEffect, useState } from 'react';
import { AppPreview } from './AppPreview';
import { Asking } from './Asking';
import { Bar } from './Bar';
import { Curtain } from './Curtain';
import { Ending } from './Ending';
import { FourSteps } from './FourSteps';
import { glide } from './glide';
import { Highlights } from './Highlights';
import s from './Landing.module.css';
import { MeetPeople } from './MeetPeople';
import { followEyes, motion, reducedMotion } from './motion';
import { Opening } from './Opening';
import { Questions } from './Questions';
import { SixPlaces } from './SixPlaces';

/** The public landing page: a scroll story, one section after another. */
export function Landing({ signedIn }: { signedIn: boolean }) {
  // Settled: the fonts are in and every scene has its final height.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let over = false;
    void document.fonts.ready.then(() => {
      if (!over) setSettled(true);
    });
    return () => {
      over = true;
    };
  }, []);

  // Then the scenes measure themselves again, and a page opened at a section (/#questions) goes back
  // to it, because the scenes above it have grown. A reload keeps its own scroll position.
  useEffect(() => {
    if (!settled) return;
    if (!reducedMotion()) motion().ScrollTrigger.refresh();
    const [visit] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (visit?.type !== 'navigate' || !window.location.hash) return;
    document
      .getElementById(window.location.hash.slice(1))
      ?.scrollIntoView({ behavior: 'instant', block: 'start' });
  }, [settled]);

  // The wheel and the links to a section glide.
  useEffect(() => glide(), []);

  // Every walking character's eyes follow the cursor.
  useEffect(() => followEyes(), []);

  return (
    <div className={s.page} id="top">
      {/* The page does its own gliding (glide.ts), so here the browser's is off. */}
      <style>{'html { scroll-behavior: auto; }'}</style>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Curtain />
      <Bar signedIn={signedIn} />

      <main id="main">
        <Opening />
        <Asking />
        <AppPreview />
        <SixPlaces />
        <Highlights />
        <MeetPeople />
        <FourSteps />
        <Questions />
      </main>
      <Ending />
    </div>
  );
}
