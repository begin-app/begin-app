/** @vitest-environment jsdom */
/**
 * The Messages screen against the real API (in-process, isolated database) for REST data,
 * with the browser WebSocket replaced by a socket the test drives, so live server events can
 * be delivered deterministically. Real end-to-end sockets are covered by the server's
 * realtime-ws tests and the Playwright two-browser test.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Messages } from '~/features/messages/Messages';
import { openDirectConversation } from '~/features/messages/conversations';
import { EMPTY_DRAFT, saveProfile } from '~/features/profile/api';
import { messagingService } from '../../../server/src/modules/messaging';
import { startBackend, type Backend } from './support/backend';
import { renderScreen } from './support/render';

class ServerSocket {
  static all: ServerSocket[] = [];
  readyState = 0;
  sent: { type: string; ref?: string; data?: Record<string, unknown> }[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(public url: string) {
    ServerSocket.all.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.({});
    });
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as ServerSocket['sent'][number]);
  }
  close() {
    this.readyState = 3;
  }
  push(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
}

let backend: Backend;
let alice: Awaited<ReturnType<Backend['user']>>;
let bob: Awaited<ReturnType<Backend['user']>>;
let conversationId: string;

beforeAll(async () => {
  backend = await startBackend();
  alice = await backend.user('Alice Realtime');
  bob = await backend.user('Bob Realtime');
  for (const p of [alice, bob]) {
    await saveProfile(
      p.api,
      { ...EMPTY_DRAFT, name: p.user.name },
      { user: p.user, profile: null },
    );
  }
  conversationId = (await openDirectConversation(alice.api, bob.user.id)).id;
  await messagingService.sendMessage(backend.harness.db, bob.user.id, {
    conversationId,
    clientMessageId: 'seed-message-1',
    content: 'Hey Alice, got a minute?',
  });
});
afterAll(() => {
  backend.cleanup();
});
afterEach(() => {
  ServerSocket.all = [];
  vi.unstubAllGlobals();
});

function renderAsAlice(url = '/app/messages') {
  vi.stubGlobal('WebSocket', ServerSocket);
  return renderScreen(<Messages />, {
    api: alice.api,
    user: { id: alice.user.id, name: alice.user.name, email: alice.user.email },
    path: '/app/messages',
    url,
    realtimeUrl: 'ws://realtime.test/api/v1/realtime',
  });
}

const socket = () => {
  const s = ServerSocket.all.at(-1);
  if (!s) throw new Error('no socket opened');
  return s;
};

describe('Direct messages', () => {
  it('lists conversations with preview, unread count and live presence', async () => {
    renderAsAlice();
    const item = await screen.findByRole('button', { name: /Bob Realtime, 1 unread/ });
    expect(within(item).getByText('Hey Alice, got a minute?')).toBeInTheDocument();
    await waitFor(() => {
      expect(socket().sent.some((e) => e.type === 'presence:subscribe')).toBe(true);
    });
    socket().push({ type: 'presence:online', data: { userId: bob.user.id } });
    expect(
      await screen.findByRole('button', { name: /Bob Realtime, online, 1 unread/ }),
    ).toBeInTheDocument();
  });

  it('opens a chat, marks it read, sends optimistically and reconciles with the server', async () => {
    const user = userEvent.setup();
    renderAsAlice(`/app/messages?c=${conversationId}`);
    expect(await screen.findByText('Hey Alice, got a minute?')).toBeInTheDocument();
    await waitFor(() => {
      expect(socket().sent.map((e) => e.type)).toEqual(
        expect.arrayContaining(['conversation:join', 'message:read']),
      );
    });

    const box = screen.getByRole('textbox', { name: 'Write a message' });
    await user.type(box, 'Line one{Shift>}{Enter}{/Shift}line two');
    expect(box).toHaveValue('Line one\nline two');
    expect(socket().sent.some((e) => e.type === 'typing:start')).toBe(true);
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('');

    const sent = socket().sent.find((e) => e.type === 'message:send');
    expect(sent?.data).toMatchObject({ conversationId, content: 'Line one\nline two' });
    const clientMessageId = String(sent?.data?.clientMessageId);
    expect(await screen.findByText('Sending…')).toBeInTheDocument();

    // The server stores it and echoes it back: the pending bubble becomes the real one.
    const at = new Date().toISOString();
    socket().push({
      type: 'message:created',
      data: {
        message: {
          id: crypto.randomUUID(),
          conversationId,
          senderId: alice.user.id,
          content: 'Line one\nline two',
          messageType: 'text',
          clientMessageId,
          createdAt: at,
          updatedAt: at,
          editedAt: null,
          deletedAt: null,
        },
      },
    });
    await waitFor(() => {
      expect(screen.queryByText('Sending…')).not.toBeInTheDocument();
    });
    expect(
      screen.getAllByText((_, el) => el?.textContent === 'Line one\nline two').length,
    ).toBeGreaterThan(0);
  });

  it('shows typing, live replies and the reconnecting state', async () => {
    renderAsAlice(`/app/messages?c=${conversationId}`);
    await screen.findByText('Hey Alice, got a minute?');
    await waitFor(() => {
      expect(socket().readyState).toBe(1);
    });

    socket().push({
      type: 'typing:started',
      data: {
        conversationId,
        userId: bob.user.id,
        expiresAt: new Date(Date.now() + 5000).toISOString(),
      },
    });
    expect(await screen.findByText('Bob is typing…')).toBeInTheDocument();

    const at = new Date(Date.now() + 1000).toISOString();
    socket().push({
      type: 'message:created',
      data: {
        message: {
          id: crypto.randomUUID(),
          conversationId,
          senderId: bob.user.id,
          content: 'Just pushed the fix',
          messageType: 'text',
          clientMessageId: 'bob-live-1',
          createdAt: at,
          updatedAt: at,
          editedAt: null,
          deletedAt: null,
        },
      },
    });
    expect(await screen.findByText('Just pushed the fix')).toBeInTheDocument();
    expect(screen.queryByText('Bob is typing…')).not.toBeInTheDocument();

    socket().drop();
    expect(await screen.findByRole('status')).toHaveTextContent(/Reconnecting/);
  });

  it('marks a message that the server rejected as failed, with retry', async () => {
    const user = userEvent.setup();
    renderAsAlice(`/app/messages?c=${conversationId}`);
    const box = await screen.findByRole('textbox', { name: 'Write a message' });
    await waitFor(() => {
      expect(socket().readyState).toBe(1);
    });
    await user.type(box, 'This one fails{Enter}');
    const sent = socket().sent.find((e) => e.type === 'message:send');
    socket().push({
      type: 'error',
      data: {
        code: 'RATE_LIMITED',
        message: 'You are sending messages too quickly',
        ref: sent?.ref,
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You are sending messages too quickly',
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    const resends = socket().sent.filter((e) => e.type === 'message:send');
    expect(resends).toHaveLength(2);
    // The retry reuses the same clientMessageId, so the server cannot store it twice.
    expect(resends[1]?.data?.clientMessageId).toBe(resends[0]?.data?.clientMessageId);
  });

  it('opens a conversation from a profile link (?with=)', async () => {
    const carol = await backend.user('Carol Realtime');
    await saveProfile(
      carol.api,
      { ...EMPTY_DRAFT, name: carol.user.name },
      { user: carol.user, profile: null },
    );
    const { router } = renderAsAlice(`/app/messages?with=${carol.user.id}`);
    expect(await screen.findByRole('heading', { name: 'Carol Realtime' })).toBeInTheDocument();
    expect(router.state.location.search).toMatch(/^\?c=/);
    expect(await screen.findByText('No messages yet. Say hello.')).toBeInTheDocument();
  });
});
