import { expect } from 'vitest';
import type { TestHarness, TestUser } from './app';

/** Creates a workspace as `owner` and returns its id. */
export async function createWorkspace(h: TestHarness, owner: TestUser, name = 'Acme') {
  const { status, body } = await h.json('/api/v1/workspaces', {
    method: 'POST',
    cookie: owner.cookie,
    body: { name },
  });
  expect(status).toBe(201);
  return body.data.id as string;
}

/** Adds `user` to the workspace with `role`, acting as `owner`. */
export async function addMember(
  h: TestHarness,
  owner: TestUser,
  workspaceId: string,
  user: TestUser,
  role: 'admin' | 'member' = 'member',
) {
  const { status } = await h.json(`/api/v1/workspaces/${workspaceId}/members`, {
    method: 'POST',
    cookie: owner.cookie,
    body: { userId: user.id, role },
  });
  expect(status).toBe(201);
}

export async function createProject(
  h: TestHarness,
  actor: TestUser,
  workspaceId: string,
  body: Record<string, unknown> = {},
) {
  const res = await h.json(`/api/v1/workspaces/${workspaceId}/projects`, {
    method: 'POST',
    cookie: actor.cookie,
    body: { name: `Project ${crypto.randomUUID().slice(0, 6)}`, ...body },
  });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}

export async function createTask(
  h: TestHarness,
  actor: TestUser,
  projectId: string,
  body: Record<string, unknown> = {},
) {
  const res = await h.json(`/api/v1/projects/${projectId}/tasks`, {
    method: 'POST',
    cookie: actor.cookie,
    body: { title: 'A task', ...body },
  });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}

export const MISSING_ID = '00000000-0000-4000-8000-000000000000';

/** Signs up a user and completes onboarding (a profile), so others can message them. */
export async function createPerson(h: TestHarness, name?: string): Promise<TestUser> {
  const person = await h.signUp(name ? { name } : {});
  const { status } = await h.json('/api/v1/profiles/me', {
    method: 'POST',
    cookie: person.cookie,
    body: { username: `u_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}` },
  });
  expect(status).toBe(201);
  return person;
}

/** Opens (or reuses) the direct conversation between `a` and `b`; returns its id. */
export async function openDirect(h: TestHarness, a: TestUser, b: TestUser): Promise<string> {
  const res = await h.json('/api/v1/conversations/direct', {
    method: 'POST',
    cookie: a.cookie,
    body: { userId: b.id },
  });
  expect([200, 201]).toContain(res.status);
  return res.body.data.id as string;
}
