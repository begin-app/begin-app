import type { CSSProperties } from 'react';
import dev from '@assets/team/dev.svg?raw';
import farhan from '@assets/team/farhan.svg?raw';
import isha from '@assets/team/isha.svg?raw';
import ishaan from '@assets/team/ishaan.svg?raw';
import kabir from '@assets/team/kabir.svg?raw';
import meera from '@assets/team/meera.svg?raw';
import nisha from '@assets/team/nisha.svg?raw';
import sana from '@assets/team/sana.svg?raw';
import riya from '@assets/team/riya.svg?raw';
import you from '@assets/team/you.svg?raw';
import { rigTeam, type TeamDrawing } from './rig';
import h from './home.module.css';

/** The characters of the new landing page, redrawn with named layers (assest/team). */
export type Member =
  'you' | 'meera' | 'dev' | 'sana' | 'kabir' | 'isha' | 'nisha' | 'farhan' | 'ishaan' | 'riya';

const DRAWINGS: Record<Member, TeamDrawing> = {
  you: rigTeam(you),
  meera: rigTeam(meera),
  dev: rigTeam(dev),
  sana: rigTeam(sana),
  kabir: rigTeam(kabir),
  isha: rigTeam(isha),
  nisha: rigTeam(nisha),
  farhan: rigTeam(farhan),
  ishaan: rigTeam(ishaan),
  riya: rigTeam(riya),
};

/**
 * Where the middle of each body is, as a share of the drawing's height. Props stick out on one
 * side, so the drawing's own middle is not it.
 */
export const BODY: Record<Member, number> = {
  you: 0.285,
  meera: 0.495,
  dev: 0.489,
  sana: 0.474,
  kabir: 0.542,
  isha: 0.547,
  nisha: 0.584,
  farhan: 0.597,
  ishaan: 0.674,
  riya: 0.658,
};

/** The middle of each whole drawing, prop included, as a share of its height. */
export const MIDDLE: Record<Member, number> = {
  you: 0.366,
  meera: 0.366,
  dev: 0.366,
  sana: 0.366,
  kabir: 0.395,
  isha: 0.395,
  nisha: 0.421,
  farhan: 0.421,
  ishaan: 0.458,
  riya: 0.458,
};

/** Where each face is in its drawing: the middle of the face across, and the eyes down. */
const FACE: Record<Member, readonly [x: number, y: number]> = {
  you: [56, 66],
  meera: [94, 79],
  dev: [93, 66],
  sana: [90, 71],
  kabir: [103, 75],
  isha: [104, 77],
  nisha: [111, 75],
  farhan: [115, 74],
  ishaan: [128, 83],
  riya: [125, 77],
};

/**
 * One of our drawings for an <img>, its coral swapped for Sky: an <img> cannot read the page's
 * colours (`--c1` in home.module.css).
 */
export function inSky(drawing: string): string {
  return `data:image/svg+xml,${encodeURIComponent(drawing.replace(/#f25c3b/gi, '#9fd0f7'))}`;
}

/**
 * A character drawn inline, so its legs can walk and its eyes can follow the cursor (unless it is
 * `still`).
 */
export function Figure({ who, still }: { who: Member; still?: boolean }) {
  const { viewBox, width, height, markup } = DRAWINGS[who];
  return (
    <svg
      viewBox={viewBox}
      style={{ aspectRatio: `${String(width)} / ${String(height)}` }}
      fill="none"
      data-folk={who}
      data-still={still ? '' : undefined}
      aria-hidden="true"
      // The markup is the project's own artwork (assest/team), rigged when this module loads.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

/** A character looking out of the box it is in. The box needs the `peek` class. */
export function Head({ who }: { who: Member }) {
  return (
    <span className={h.head} style={{ '--body': BODY[who] } as CSSProperties}>
      <Figure who={who} />
    </span>
  );
}

/** A round portrait: the character's head, hair and shoulders. `size` is in px. */
export function Portrait({ who, size }: { who: Member; size: number }) {
  const { width, height } = DRAWINGS[who];
  const [x, y] = FACE[who];
  const scale = (0.8 * size) / 60; // bodies are 60 units wide
  return (
    <span className={h.portrait} style={{ width: size, height: size }} aria-hidden="true">
      <span
        style={{
          top: 0.6 * size - y * scale,
          left: size / 2 - x * scale,
          width: width * scale,
          height: height * scale,
        }}
      >
        <Figure who={who} still />
      </span>
    </span>
  );
}
