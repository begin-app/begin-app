import { expect, test } from '@playwright/test';

test.describe('landing page', () => {
  test('server-renders the story and says the examples are examples', async ({ page, request }) => {
    const html = await (await request.get('/')).text();
    expect(html).toContain('The people, startups and work on this page are examples.');
    await page.goto('/');
    await expect(page.getByRole('link', { name: /Begin/ }).first()).toBeVisible();
    await expect(
      page.getByText('The people, startups and work on this page are examples.'),
    ).toBeVisible();
  });

  test('the curtain lifts once, and the empty place is filled as you scroll on', async ({
    page,
  }) => {
    await page.goto('/');
    const curtain = page.locator('[data-curtain]');
    await expect(curtain).toBeVisible();
    await expect(curtain).toBeHidden();
    const place = page.getByRole('button', { name: /for the empty place|Meet someone else/ });
    await page.mouse.move(5, 5);
    await page.mouse.wheel(0, 500);
    await expect(place).toHaveAccessibleName(/Meet someone else$/);

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(curtain).toBeHidden();
  });

  test('a link to a section opens at that section', async ({ page }) => {
    await page.goto('/#questions');
    await expect(page.locator('#questions')).toBeInViewport();
  });

  test('asking around: the messages fill the gap while the screen holds still', async ({
    page,
  }) => {
    await page.goto('/#lost');
    const section = page.getByRole('region', { name: /^Startups ask everywhere/ });
    const ask = section.getByText('Let me ask around');
    await expect(section).toBeInViewport();
    await expect(ask).toBeHidden();
    await section.evaluate((el) => {
      const end = el.getBoundingClientRect().bottom + window.scrollY - window.innerHeight;
      window.scrollTo({ top: end, behavior: 'instant' });
    });
    await expect(ask).toBeInViewport();
    await expect(section.getByText('Anyone know a designer?')).toBeInViewport();
  });

  test('the squares clear and the app picture stays busy', async ({ page }) => {
    await page.goto('/#how-it-works');
    const app = page.getByRole('img', { name: /^An example of the Today page/ });
    await app.evaluate((el) => {
      el.scrollIntoView({ behavior: 'instant', block: 'center' });
    });
    await expect(page.locator('[data-square]').first()).toBeHidden();
    await expect(app).toContainText('I redrew a clinic’s booking screen this week.');
    await expect(app).toContainText('Sent');
  });

  test('six loose pieces become one page while the screen holds still', async ({ page }) => {
    await page.goto('/#places');
    const sheet = page.getByRole('img', { name: /^One page holds the whole search/ });
    const hello = sheet.getByText('Say hello');
    // Whether the last piece is still outside the page it belongs to.
    const away = async () => {
      const [a, b] = [await hello.boundingBox(), await sheet.boundingBox()];
      if (!a || !b) throw new Error('not laid out');
      return a.x > b.x + b.width || a.x + a.width < b.x;
    };
    const scrollTo = (share: number) =>
      sheet.evaluate((el, at) => {
        const run = el.parentElement?.parentElement as HTMLElement;
        const top = run.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({
          top: top + at * (run.offsetHeight - window.innerHeight),
          behavior: 'instant',
        });
      }, share);
    await scrollTo(0);
    await expect.poll(away).toBe(true);
    await scrollTo(1);
    await expect.poll(away).toBe(false);
    await expect(sheet).toBeInViewport({ ratio: 1 });
  });

  test('resting the mouse on a closed panel opens it', async ({ page }) => {
    await page.goto('/#highlights');
    const row = page.getByRole('region', { name: 'Everything around the first hello.' });
    const panel = row.getByRole('button', { name: 'Keep the people you like' });
    await expect(panel).toHaveAttribute('aria-expanded', 'false');
    await panel.hover();
    await expect(panel).toHaveAttribute('aria-expanded', 'true');
    await expect(row.getByText('Save someone now and decide later.')).toBeVisible();
    await expect(row.getByText('One plain sentence is enough to start.')).toBeHidden();
  });

  test('pointing at a card turns it to show who made the work', async ({ page }) => {
    await page.goto('/#people');
    const card = page.getByRole('button', { name: /Made by Riya, video maker/ });
    const matrix = () =>
      card.evaluate((el) => getComputedStyle(el.firstElementChild as Element).transform);
    await page.mouse.move(2, 2);
    await expect.poll(matrix).toBe('none');
    await card.hover();
    // Half a turn: the card's width now runs the other way.
    await expect.poll(matrix).toMatch(/^matrix3d\(-1, /);
  });

  test('the character climbs the steps as you scroll', async ({ page }) => {
    await page.goto('/#steps');
    const steps = page.getByRole('region', { name: 'Four steps to a first day together.' });
    const walker = steps.locator('svg[data-folk]');
    const last = steps.getByRole('listitem').last();
    const onLast = async () => {
      const [a, b] = [await walker.boundingBox(), await last.boundingBox()];
      return Boolean(a && b && a.x + a.width > b.x);
    };
    // Puts the top of the stairs this far down the screen.
    const scrollTo = (share: number) =>
      steps.locator('ol').evaluate((el, at) => {
        window.scrollTo({
          top: el.getBoundingClientRect().top + window.scrollY - at * window.innerHeight,
          behavior: 'instant',
        });
      }, share);
    await scrollTo(0.5);
    await expect.poll(onLast).toBe(false);
    await scrollTo(-0.15);
    await expect.poll(onLast).toBe(true);
  });

  test('a heading already on screen after a reload does not vanish and come back', async ({
    page,
  }) => {
    await page.goto('/#people');
    await expect(page.getByRole('heading', { name: 'People you could meet.' })).toBeInViewport();
    await page.addInitScript(() => {
      const seen: number[] = [];
      Object.assign(window, { seen });
      const look = () => {
        const word = document.querySelector('#people-title [data-rise]');
        if (word) seen.push(new DOMMatrix(getComputedStyle(word).transform).f);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'People you could meet.' })).toBeInViewport();
    await page.waitForTimeout(1000);
    const moved = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
    expect(moved.length).toBeGreaterThan(10);
    expect(Math.max(...moved)).toBe(0);
  });

  test('the wheel glides, and a link glides to its section', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-curtain]')).toBeHidden();
    const y = () => page.evaluate(() => window.scrollY);
    await page.mouse.move(5, 400);
    await page.mouse.wheel(0, 600);
    // Partway first, then all of it.
    await expect.poll(y, { intervals: [20] }).toBeGreaterThan(0);
    expect(await y()).toBeLessThan(600);
    await expect.poll(y).toBe(600);

    await page.mouse.wheel(0, -100);
    await page.getByRole('navigation', { name: 'Main' }).getByText('Questions').click();
    await expect(page).toHaveURL(/#questions$/);
    await expect
      .poll(() => page.locator('#questions').evaluate((el) => el.getBoundingClientRect().top))
      .toBeCloseTo(72, -1);
  });

  test('the character leans out of the letter you point at, then climbs onto the n', async ({
    page,
  }) => {
    await page.goto('/#questions');
    const end = page.getByRole('contentinfo');
    const climber = end.locator('[data-peek]');
    const middle = async () => {
      const box = await climber.boundingBox();
      return box ? box.x + box.width / 2 : NaN;
    };
    const point = async (letter: string) => {
      const at = end.locator('[data-letter]', { hasText: letter });
      await at.hover();
      const box = await at.boundingBox();
      if (!box) throw new Error('not laid out');
      return box;
    };
    await page.evaluate(() => {
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
    });
    await expect(end.getByRole('link', { name: 'Find your people' })).toBeVisible();
    for (const letter of ['b', 'n']) {
      const { x, width } = await point(letter);
      await expect.poll(middle).toBeGreaterThan(x);
      await expect.poll(middle).toBeLessThan(x + width);
    }
  });

  test('one answer is open at a time', async ({ page }) => {
    await page.goto('/#questions');
    const first = page.getByText(/^You say who you need, see people nearby/);
    const answer = page.getByText(/^Startups also need design/);
    await expect(first).toBeVisible();
    await expect(answer).toBeHidden();
    await page.getByRole('button', { name: 'I do not code. Will anyone want me?' }).click();
    await expect(answer).toBeVisible();
    await expect(first).toBeHidden();
  });

  test('unknown pages get a real 404 @mobile', async ({ page }) => {
    const res = await page.goto('/no-such-page');
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
