import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { postAt } from '~/features/landing/AppPreview';
import { standAt } from '~/features/landing/FourSteps';
import { EVERYONE } from '~/features/landing/cast';
import { BOB, gait, LEG_DEG, PUPIL_REACH, pupilToward, STRIDE_PX } from '~/features/landing/motion';
import { boxOf, children, innerOf, rigFolk, rigTeam, stripIds } from '~/features/landing/rig';

const assets = fileURLToPath(new URL('../../../../assest/', import.meta.url));
const read = (path: string) => readFileSync(assets + path, 'utf8');
const count = (markup: string, needle: string) => markup.split(needle).length - 1;

describe('character rig', () => {
  const files = readdirSync(assets + 'folk').filter((f) => f.endsWith('.svg'));

  it('finds a drawing for every cast member', () => {
    expect(files.map((f) => f.replace('.svg', '')).sort()).toEqual([...EVERYONE].sort());
  });

  it.each(files)('rigs %s into legs, upper body, eyes and pupils with no ids left', (file) => {
    const rig = rigFolk(read(`folk/${file}`));
    expect(count(rig.markup, 'data-part="leg-l"')).toBe(1);
    expect(count(rig.markup, 'data-part="leg-r"')).toBe(1);
    expect(count(rig.markup, 'data-part="upper"')).toBe(1);
    expect(count(rig.markup, 'data-part="eye"')).toBe(2);
    expect(count(rig.markup, 'data-part="pupil"')).toBe(2);
    expect(rig.markup).not.toMatch(/\sid="/);
    expect(rig.width).toBeGreaterThan(0);
    expect(rig.height).toBeGreaterThan(0);

    // Legs rotate from the hip: the first point of each leg path.
    expect(rig.markup).toMatch(
      /data-part="leg-l" style="transform-box:view-box;transform-origin:[\d.]+px [\d.]+px"/,
    );
  });

  it('refuses drawings without the expected layers', () => {
    expect(() =>
      rigFolk('<svg viewBox="0 0 10 10"><g id="x"><path id="Vector_2" d="M0 0"/></g></svg>'),
    ).toThrow('Missing layer Vector');
    expect(() => rigFolk('<svg width="10"></svg>')).toThrow('No viewBox');
    expect(() => rigFolk('<svg viewBox="0 0 1 1"></svg>')).toThrow('Empty drawing');
    expect(() =>
      rigFolk('<svg viewBox="0 0 1 1"><g><path id="Vector" d="M0 0 L1 1"/></g></svg>'),
    ).toThrow('Legs are not two subpaths');
  });

  it('splits markup into direct children, keeping nested groups whole', () => {
    const parts = children('<path id="a" d="M0 0"/><g id="b"><g><circle r="1"/></g></g><rect/>');
    expect(parts.map((p) => p.id)).toEqual(['a', 'b', null]);
    expect(parts[1]?.markup).toBe('<g id="b"><g><circle r="1"/></g></g>');
  });

  it('reads the inside of a group by id and strips ids', () => {
    const svg = '<svg viewBox="0 0 1 1"><g id="outer"><g id="inner"><path/></g></g></svg>';
    expect(innerOf(svg, 'outer')).toBe('<g id="inner"><path/></g>');
    expect(innerOf(svg)).toBe('<g id="outer"><g id="inner"><path/></g></g>');
    expect(() => innerOf(svg, 'missing')).toThrow('No element missing');
    expect(() => innerOf('<svg><g id="x"><path/>', 'x')).toThrow('Unclosed g');
    expect(stripIds('<g id="a"><path id="b"/></g>')).toBe('<g><path/></g>');
  });
});

describe('redrawn team rig', () => {
  const files = readdirSync(assets + 'team').filter((f) => f.endsWith('.svg'));

  it.each(files)('rigs %s with the same parts, in the page colour', (file) => {
    const { markup, width, height } = rigTeam(read(`team/${file}`));
    for (const part of ['leg-l', 'leg-r', 'upper']) {
      expect(count(markup, `data-part="${part}"`), part).toBe(1);
    }
    expect(markup).toMatch(
      /data-part="leg-l" style="transform-box:view-box;transform-origin:[\d.]+px [\d.]+px"/,
    );
    // Two pupils and the highlight on each.
    expect(count(markup, 'data-part="pupil"')).toBe(4);
    expect(markup).not.toMatch(/\sid="/);
    expect(markup).not.toMatch(/#f25c3b/i);
    expect(markup).toContain('var(--c1)');
    expect(width).toBeGreaterThan(0);
    expect(height).toBe(190);
  });

  it('refuses drawings without the expected layers', () => {
    expect(() => rigTeam('<svg viewBox="0 0 1 1"><g id="x"><path d="M0 0"/></g></svg>')).toThrow(
      'Missing layer leg-l',
    );
  });
});

describe('scene boxes', () => {
  it('measures absolute paths, circles, ellipses and rects', () => {
    expect(boxOf('<path d="M10 20 H30 V40 L5 25 C 0 0 1 1 2 2 Z"/>')).toEqual({
      x: 0,
      y: 0,
      width: 30,
      height: 40,
    });
    expect(
      boxOf('<circle cx="10" cy="10" r="5"/><ellipse cx="30" cy="10" rx="2" ry="4"/>'),
    ).toEqual({ x: 5, y: 5, width: 27, height: 10 });
    expect(boxOf('<rect x="1" y="2" width="3" height="4"/>')).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });

  it('rejects relative paths and empty markup', () => {
    expect(() => boxOf('<path d="m0 0 l1 1"/>')).toThrow('Relative path command m');
    expect(() => boxOf('<g></g>')).toThrow('Nothing to measure');
  });
});

describe('walking and eyes', () => {
  it('swings the legs ±24° once per 22 px·2π and bobs up to 3 px', () => {
    expect(gait(0)).toEqual({ leg: 0, bob: -0 });
    const quarter = gait((Math.PI / 2) * STRIDE_PX);
    expect(quarter.leg).toBeCloseTo(LEG_DEG);
    expect(quarter.bob).toBeCloseTo(-BOB);
    for (let d = 0; d < 500; d += 7) {
      const g = gait(d);
      expect(Math.abs(g.leg)).toBeLessThanOrEqual(LEG_DEG);
      expect(g.bob).toBeLessThanOrEqual(0);
      expect(g.bob).toBeGreaterThanOrEqual(-BOB);
    }
  });

  it('turns pupils toward the pointer, up to 2.4 units, less vertically', () => {
    expect(pupilToward(0, 0)).toEqual({ x: 0, y: 0 });
    expect(pupilToward(1000, 0).x).toBeCloseTo(PUPIL_REACH);
    expect(pupilToward(0, 1000).y).toBeCloseTo(PUPIL_REACH * 0.8);
    expect(pupilToward(-80, 0).x).toBeCloseTo(-PUPIL_REACH / 2);
  });
});

describe('layout helpers', () => {
  it('stands the character on each step, and lifts it on the way to the next', () => {
    expect([0, 1, 2, 3].map(standAt)).toEqual([
      { left: 12.5, bottom: 40 },
      { left: 37.5, bottom: 52 },
      { left: 62.5, bottom: 64 },
      { left: 87.5, bottom: 76 },
    ]);
    expect(standAt(0.5)).toEqual({ left: 25, bottom: 53 });
  });

  it('brings the same posts round again, before and after the first', () => {
    expect(postAt(4)).toBe(postAt(0));
    expect(postAt(-1)).toBe(postAt(3));
    expect(new Set([0, 1, 2, 3].map(postAt)).size).toBe(4);
  });
});
