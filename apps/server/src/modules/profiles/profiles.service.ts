import type { Database } from '@begin/db';
import type { CreateProfileInput, SocialLinkInput, UpdateProfileInput } from '@begin/validators';
import { conflict, notFound, withUniqueConflict } from '../../lib/errors';
import { isBlockedEitherWay } from '../safety/safety.repository';
import * as repo from './profiles.repository';
import type { ProfileTag, ProfileView } from './profiles.types';

const USERNAME_TAKEN = 'This username is already taken';

export async function getMyProfile(db: Database, userId: string): Promise<ProfileView> {
  const profile = await repo.findByUserId(db, userId);
  if (!profile) throw notFound('Profile');
  return profile;
}

export async function createProfile(
  db: Database,
  userId: string,
  input: CreateProfileInput,
): Promise<ProfileView> {
  if (await repo.profileExists(db, userId)) throw conflict('Profile already exists');
  await withUniqueConflict(USERNAME_TAKEN, () =>
    repo.insertProfile(db, {
      userId,
      username: input.username,
      headline: input.headline ?? null,
      bio: input.bio ?? null,
      location: input.location ?? null,
      isPublic: input.isPublic ?? true,
    }),
  );
  return getMyProfile(db, userId);
}

export async function updateProfile(
  db: Database,
  userId: string,
  input: UpdateProfileInput,
): Promise<ProfileView> {
  const updated = await withUniqueConflict(USERNAME_TAKEN, () =>
    repo.updateProfile(db, userId, input),
  );
  if (!updated) throw notFound('Profile');
  return getMyProfile(db, userId);
}

/**
 * Public profile lookup. Private profiles are visible only to their owner; to everyone
 * else they do not exist.
 */
export function canSeeProfile(profile: { userId: string; isPublic: boolean }, viewerId: string) {
  return profile.isPublic || profile.userId === viewerId;
}

/** Visible, and no block between the two people: a blocked profile simply does not exist. */
async function canViewerSee(
  db: Database,
  profile: { userId: string; isPublic: boolean },
  viewerId: string,
): Promise<boolean> {
  if (!canSeeProfile(profile, viewerId)) return false;
  return profile.userId === viewerId || !(await isBlockedEitherWay(db, viewerId, profile.userId));
}

export async function getProfileByUsername(
  db: Database,
  viewerId: string,
  username: string,
): Promise<ProfileView> {
  const profile = await repo.findByUsername(db, username);
  if (!profile || !(await canViewerSee(db, profile, viewerId))) throw notFound('Profile');
  return profile;
}

export async function getProfileByUserId(
  db: Database,
  viewerId: string,
  userId: string,
): Promise<ProfileView> {
  const profile = await repo.findByUserId(db, userId);
  if (!profile || !(await canViewerSee(db, profile, viewerId))) throw notFound('Profile');
  return profile;
}

export function addSocialLink(db: Database, userId: string, input: SocialLinkInput) {
  return withUniqueConflict('A link for this platform already exists', () =>
    repo.insertSocialLink(db, userId, input.platform, input.url),
  );
}

export async function removeSocialLink(db: Database, userId: string, linkId: string) {
  if (!(await repo.deleteSocialLink(db, userId, linkId))) throw notFound('Social link');
}

export function addTag(
  db: Database,
  kind: repo.TagKind,
  userId: string,
  name: string,
): Promise<ProfileTag> {
  return withUniqueConflict(`This ${kind} is already on your profile`, () =>
    repo.insertTag(db, kind, userId, name),
  );
}

export async function removeTag(db: Database, kind: repo.TagKind, userId: string, id: string) {
  if (!(await repo.deleteTag(db, kind, userId, id))) {
    throw notFound(kind === 'skill' ? 'Skill' : 'Interest');
  }
}
