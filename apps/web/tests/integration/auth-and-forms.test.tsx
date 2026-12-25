/** @vitest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthForm } from '~/features/auth/AuthForm';
import { Messages } from '~/features/messages/Messages';
import { EMPTY_DRAFT, saveProfile } from '~/features/profile/api';
import {
  addToPage,
  createAsk,
  createVenture,
  fetchVentures,
  inviteToVenture,
} from '~/features/ventures/api';
import { acceptRequest } from '~/features/requests/api';
import { StartVenture } from '~/features/ventures/StartVenture';
import { startBackend, type Backend } from './support/backend';
import { renderScreen } from './support/render';

let backend: Backend;
const assign = vi.fn<(url: string) => void>();

beforeAll(async () => {
  backend = await startBackend();
  // The Better Auth browser client calls this origin; route it to the in-process API.
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const headers = new Headers(req.headers);
    headers.set('origin', 'http://localhost:5173');
    return backend.harness.app.request(
      url.pathname + url.search,
      { method: req.method, headers, body: init?.body ?? null },
      backend.harness.env,
    );
  });
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin: 'http://localhost:5173',
      href: 'http://localhost:5173/',
      pathname: '/',
      search: '',
      hash: '',
      assign,
    },
  });
});

beforeEach(() => assign.mockReset());

afterAll(() => {
  vi.unstubAllGlobals();
  backend.cleanup();
});

describe('sign up and log in', () => {
  it('checks the fields before calling the server', async () => {
    const user = userEvent.setup();
    render(<AuthForm mode="signup" next="/app" />);
    await user.type(screen.getByLabelText('College email'), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Tell us your name')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters')).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('creates an account through the real API and goes to onboarding', async () => {
    const user = userEvent.setup();
    render(<AuthForm mode="signup" next="/app" />);
    await user.type(screen.getByLabelText('Full name'), 'Aarav Menon');
    await user.type(screen.getByLabelText('College email'), 'aarav@campus.test');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/onboarding');
    });
  });

  it('says when the email is taken, and when a password is wrong', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<AuthForm mode="signup" next="/app" />);
    await user.type(screen.getByLabelText('Full name'), 'Aarav Again');
    await user.type(screen.getByLabelText('College email'), 'aarav@campus.test');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/already exists/)).toBeInTheDocument();
    unmount();

    render(<AuthForm mode="login" next="/app/people" />);
    await user.type(screen.getByLabelText('Email'), 'aarav@campus.test');
    await user.type(screen.getByLabelText('Password'), 'not-the-password');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    // Password hashing is deliberately slow and CPU-bound; when the server and web suites
    // run in parallel it can exceed the 1 s default wait, so these two waits allow longer.
    expect(
      await screen.findByText('That email and password do not match.', {}, { timeout: 5000 }),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(
      () => {
        expect(assign).toHaveBeenCalledWith('/app/people');
      },
      { timeout: 5000 },
    );
  });

  it('is honest when an OAuth provider is not configured on the server', async () => {
    const user = userEvent.setup();
    render(<AuthForm mode="login" next="/app" />);
    await user.click(screen.getByRole('button', { name: 'Continue with GitHub' }));
    expect(await screen.findByText(/not set up on this server yet/)).toBeInTheDocument();
  });
});

describe('Start a venture', () => {
  it('needs a name and one line, then creates the venture page', async () => {
    const { user: me, api } = await backend.user('Founder One');
    const user = userEvent.setup();
    const { router } = renderScreen(<StartVenture />, {
      api,
      user: { id: me.id, name: me.name, email: me.email },
      path: '/app/ventures/new',
    });
    const create = await screen.findByRole('button', { name: 'Create the page' });
    expect(create).toBeDisabled();
    expect(screen.getByText('Add a name and one line to continue.')).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Tiffin Run');
    await user.type(
      screen.getByRole('textbox', { name: /One line about it/ }),
      'Home food delivered to the hostel gate',
    );
    await user.click(screen.getByRole('button', { name: 'Create the page' }));

    await waitFor(() => {
      expect(router.state.location.search).toMatch(/^\?v=/);
    });
    const [venture] = await fetchVentures(api);
    expect(venture).toMatchObject({
      name: 'Tiffin Run',
      text: { oneLine: 'Home food delivered to the hostel gate' },
    });
    expect(router.state.location.search).toBe(`?v=${venture!.id}`);
  });
});

describe('Messages', () => {
  it('shows the conversation on an ask and sends a message', async () => {
    const a = await backend.user('Owner Two');
    const b = await backend.user('Helper Two');
    await saveProfile(
      b.api,
      { ...EMPTY_DRAFT, name: 'Helper Two' },
      { user: b.user, profile: null },
    );
    const id = await createVenture(a.api, {
      name: 'Bench',
      oneLine: 'Lab benches',
      problem: '',
      idea: '',
      topics: [],
      stageIndex: 0,
    });
    const token = await inviteToVenture(a.api, id, b.user.email);
    await acceptRequest(b.api, token);
    const venture = (await fetchVentures(a.api))[0]!;
    await addToPage(a.api, venture, b.user.id);
    const askId = await createAsk(a.api, venture, {
      title: 'Solder sensors',
      description: '',
      skills: [],
      hours: 2,
      role: '',
      gets: '',
    });

    const user = userEvent.setup();
    renderScreen(<Messages />, {
      api: a.api,
      user: { id: a.user.id, name: a.user.name, email: a.user.email },
      path: '/app/messages',
      url: `/app/messages?thread=${askId}`,
    });
    const box = await screen.findByRole('textbox', { name: 'Write a message' });
    await user.type(box, 'Anyone free this week?{Enter}');
    expect(await screen.findByText('Anyone free this week?')).toBeInTheDocument();
    expect(box).toHaveValue('');
  });

  it('shows an empty state with a way forward on both tabs', async () => {
    const c = await backend.user('Quiet Three');
    const user = userEvent.setup();
    renderScreen(<Messages />, {
      api: c.api,
      user: { id: c.user.id, name: c.user.name, email: c.user.email },
      path: '/app/messages',
    });
    // Direct messages is the default tab.
    expect(await screen.findByText('No conversations yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find people' })).toHaveAttribute(
      'href',
      '/app/people',
    );
    await user.click(screen.getByRole('radio', { name: 'Open call threads' }));
    expect(await screen.findByText('Your seat is saved')).toBeInTheDocument();
  });
});
