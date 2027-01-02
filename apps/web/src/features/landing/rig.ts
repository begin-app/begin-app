/**
 * Rigs the designed character drawings (assest/folk/*.svg, exported from Figma) so parts can move.
 *
 * Every character file has the same layers:
 *   Vector            both legs, as two subpaths (left first)
 *   Vector_2          body
 *   Vector_3 / _5     eye whites (left / right)
 *   Vector_4 / _6     pupils (left / right)
 *   Eye light / _2    the highlight on each pupil
 *   Shoe / Shoe_2     the shoes
 *   everything else   mouth, arms, prop, cheeks
 *
 * The rig turns that into:
 *   <g data-part="leg-l">  left leg + its shoe, rotating from the hip
 *   <g data-part="leg-r">  right leg + its shoe
 *   <g data-part="upper">  body, face and prop (bobs on each step)
 *     <g data-part="eye"> eye white + <g data-part="pupil"> pupil + highlight </g> </g>
 *
 * Ids are removed so the same character can appear many times on one page. Pure string work, so
 * it runs the same on the server and in the browser.
 */

export interface Rigged {
  viewBox: string;
  width: number;
  height: number;
  /** Inner markup for an <svg> with the viewBox above. */
  markup: string;
  /** The point midway between the eyes, in viewBox units. */
  eyes: { x: number; y: number };
  /** The middle of the body, across, and its bottom edge. */
  body: { x: number; bottom: number };
}

interface Element {
  id: string | null;
  markup: string;
}

const ID = /\sid="([^"]*)"/;

/** Splits the inside of a group into its direct children (one level of nested <g> supported). */
export function children(inner: string): Element[] {
  const out: Element[] = [];
  const tag = /<(\/?)([a-zA-Z]+)\b([^>]*?)(\/?)>/g;
  let depth = 0;
  let start = -1;
  let id: string | null = null;
  for (let m = tag.exec(inner); m; m = tag.exec(inner)) {
    const [whole, closing, , attrs = '', selfClosing] = m;
    if (closing) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        out.push({ id, markup: inner.slice(start, m.index + whole.length) });
        start = -1;
      }
      continue;
    }
    if (depth === 0) {
      id = ID.exec(attrs)?.[1] ?? null;
      if (selfClosing) {
        out.push({ id, markup: whole });
        continue;
      }
      start = m.index;
    }
    if (!selfClosing) depth += 1;
  }
  return out;
}

/** The inner markup of the first <g> with this id (or of the <svg> when no id is given). */
export function innerOf(svg: string, id?: string): string {
  const open = id ? svg.indexOf(`id="${id}"`) : svg.indexOf('<svg');
  if (open < 0) throw new Error(`No element ${id ?? 'svg'}`);
  const tagStart = svg.lastIndexOf('<', open);
  const bodyStart = svg.indexOf('>', open) + 1;
  const name = /^<([a-zA-Z]+)/.exec(svg.slice(tagStart))?.[1] ?? 'g';
  // Find the matching close tag by depth.
  const tag = new RegExp(`<(/?)${name}\\b[^>]*?(/?)>`, 'g');
  tag.lastIndex = bodyStart;
  let depth = 1;
  for (let m = tag.exec(svg); m; m = tag.exec(svg)) {
    if (m[2]) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return svg.slice(bodyStart, m.index);
  }
  throw new Error(`Unclosed ${name}`);
}

export function stripIds(markup: string): string {
  return markup.replace(/\sid="[^"]*"/g, '');
}

function attr(markup: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(markup)?.[1] ?? null;
}

/** First point of an absolute path. */
function startOf(d: string): [number, number] {
  const m = /M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(d);
  if (!m) throw new Error('Path has no move');
  return [Number(m[1]), Number(m[2])];
}

function size(svg: string): { viewBox: string; width: number; height: number } {
  const viewBox = attr(svg.slice(0, svg.indexOf('>')), 'viewBox');
  if (!viewBox) throw new Error('No viewBox');
  const [, , w = 0, h = 0] = viewBox.split(/\s+/).map(Number);
  return { viewBox, width: w, height: h };
}

/** How far each leg reaches up inside the body, in drawing units. */
const LEG_TUCK = 8;

/** Rig one character drawing. Throws if the file does not have the expected layers. */
export function rigFolk(svg: string): Rigged {
  const dims = size(svg);
  const root = children(innerOf(svg, undefined))[0];
  if (!root) throw new Error('Empty drawing');
  const parts = children(
    root.markup.slice(root.markup.indexOf('>') + 1, root.markup.lastIndexOf('</g>')),
  );
  const byId = new Map(parts.map((p) => [p.id, p]));
  const need = (id: string) => {
    const p = byId.get(id);
    if (!p) throw new Error(`Missing layer ${id}`);
    return p;
  };

  const legs = need('Vector');
  const d = attr(legs.markup, 'd') ?? '';
  const split = d.indexOf('M', 1);
  if (split < 0) throw new Error('Legs are not two subpaths');
  const left = d.slice(0, split);
  const right = d.slice(split);
  const hipL = startOf(left);
  const hipR = startOf(right);
  // The top of each leg is tucked up behind the body, so no gap opens when the body bobs.
  const legPath = (dd: string) => {
    const [x, y] = startOf(dd);
    const tucked = `M${String(x)} ${String(y - LEG_TUCK)}V${String(y)}${dd.replace(/^\s*M\s*-?[\d.]+[\s,]+-?[\d.]+/, '')}`;
    return stripIds(legs.markup.replace(/\sd="[^"]*"/, ` d="${tucked}"`));
  };

  // Shoes go with the nearer leg.
  const shoes = [need('Shoe'), need('Shoe_2')];
  const shoeX = (s: Element) => startOf(attr(s.markup, 'd') ?? '')[0];
  const [shoeL, shoeR] =
    Math.abs(shoeX(shoes[0] as Element) - hipL[0]) <= Math.abs(shoeX(shoes[0] as Element) - hipR[0])
      ? (shoes as [Element, Element])
      : ([shoes[1], shoes[0]] as [Element, Element]);

  const eye = (white: string, pupil: string, light: string) =>
    `<g data-part="eye">${stripIds(need(white).markup)}<g data-part="pupil">${stripIds(
      need(pupil).markup,
    )}${stripIds(need(light).markup)}</g></g>`;

  const used = new Set([
    'Vector',
    'Shoe',
    'Shoe_2',
    'Vector_4',
    'Vector_6',
    'Eye light',
    'Eye light_2',
  ]);
  const upper = parts
    .filter((p) => !used.has(p.id ?? ''))
    .map((p) => {
      if (p.id === 'Vector_3') return eye('Vector_3', 'Vector_4', 'Eye light');
      if (p.id === 'Vector_5') return eye('Vector_5', 'Vector_6', 'Eye light_2');
      return stripIds(p.markup);
    })
    .join('');

  const hip = ([x, y]: [number, number]) =>
    ` style="transform-box:view-box;transform-origin:${String(x)}px ${String(y)}px"`;
  const markup =
    `<g data-part="leg-l"${hip(hipL)}>${legPath(left)}${stripIds(shoeL.markup)}</g>` +
    `<g data-part="leg-r"${hip(hipR)}>${legPath(right)}${stripIds(shoeR.markup)}</g>` +
    `<g data-part="upper">${upper}</g>`;
  const eyes = boxOf(need('Vector_3').markup + need('Vector_5').markup);
  const body = boxOf(need('Vector_2').markup);
  return {
    ...dims,
    markup,
    eyes: { x: eyes.x + eyes.width / 2, y: eyes.y + eyes.height / 2 },
    // Every body is drawn 60 units wide; boxOf counts Bezier handles, so only its left edge is exact.
    body: { x: body.x + 30, bottom: body.y + body.height },
  };
}

/** Gives a drawing the page's colour (`--c1` in home.module.css) in place of its coral. */
export function inPageColour(svg: string): string {
  return svg.replace(/#f25c3b/gi, 'var(--c1)');
}

export type TeamDrawing = Pick<Rigged, 'viewBox' | 'width' | 'height' | 'markup'>;

/**
 * Rig one of the redrawn characters (assest/team). Their layers are already named: `leg-l` and
 * `leg-r` are groups, and the pupils and their highlights are separate shapes. The parts get the
 * same `data-part` names as above, so walking and eye-following work on both sets.
 */
export function rigTeam(svg: string): TeamDrawing {
  const root = children(innerOf(svg))[0];
  if (!root) throw new Error('Empty drawing');
  const parts = children(
    root.markup.slice(root.markup.indexOf('>') + 1, root.markup.lastIndexOf('</g>')),
  );
  const leg = (id: 'leg-l' | 'leg-r') => {
    const part = parts.find((p) => p.id === id);
    if (!part) throw new Error(`Missing layer ${id}`);
    const [x, y] = startOf(attr(part.markup, 'd') ?? '');
    const hip = `transform-box:view-box;transform-origin:${String(x)}px ${String(y)}px`;
    return stripIds(part.markup).replace('<g', `<g data-part="${id}" style="${hip}"`);
  };
  const upper = parts
    .filter((p) => p.id !== 'leg-l' && p.id !== 'leg-r')
    .map((p) =>
      /^(Pupil|Eye light)/.test(p.id ?? '')
        ? `<g data-part="pupil">${stripIds(p.markup)}</g>`
        : stripIds(p.markup),
    )
    .join('');
  return {
    ...size(svg),
    markup: inPageColour(`${leg('leg-l')}${leg('leg-r')}<g data-part="upper">${upper}</g>`),
  };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Bounding box of a group's drawing, from its absolute path data, circles, ellipses and rects.
 * Bezier control points are included, so the box can be a little generous.
 */
export function boxOf(markup: string): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const m of markup.matchAll(/\sd="([^"]*)"/g)) {
    const tokens = (m[1] ?? '').match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
    let cmd = 'M';
    let i = 0;
    while (i < tokens.length) {
      const t = tokens[i] as string;
      if (/[A-Za-z]/.test(t)) {
        cmd = t;
        i += 1;
        if (cmd === 'Z') continue;
        if (cmd !== cmd.toUpperCase()) throw new Error(`Relative path command ${cmd}`);
        continue;
      }
      if (cmd === 'H') xs.push(Number(t));
      else if (cmd === 'V') ys.push(Number(t));
      else {
        xs.push(Number(t));
        ys.push(Number(tokens[i + 1]));
        i += 1;
      }
      i += 1;
    }
  }
  for (const m of markup.matchAll(/<(circle|ellipse)\b([^>]*)>/g)) {
    const a = m[2] ?? '';
    const cx = Number(attr(a, 'cx'));
    const cy = Number(attr(a, 'cy'));
    const rx = Number(attr(a, 'rx') ?? attr(a, 'r'));
    const ry = Number(attr(a, 'ry') ?? attr(a, 'r'));
    xs.push(cx - rx, cx + rx);
    ys.push(cy - ry, cy + ry);
  }
  for (const m of markup.matchAll(/<rect\b([^>]*)>/g)) {
    const a = m[1] ?? '';
    const x = Number(attr(a, 'x') ?? 0);
    const y = Number(attr(a, 'y') ?? 0);
    xs.push(x, x + Number(attr(a, 'width')));
    ys.push(y, y + Number(attr(a, 'height')));
  }
  if (!xs.length || !ys.length) throw new Error('Nothing to measure');
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
