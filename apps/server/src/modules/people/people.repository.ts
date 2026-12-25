import { user, userInterest, userProfile, userSkill, type Executor } from '@begin/db';
import { and, asc, count, eq, exists, inArray, or, sql, type SQL } from 'drizzle-orm';
import { pageOffset } from '../../lib/pagination';
import { containsText } from '../../lib/sql';
import { notBlockedWith } from '../safety/safety.repository';
import type { PeopleFilters, PersonSummary } from './people.types';

/**
 * Searches public profiles. Each requested skill/interest must be present (AND semantics),
 * so adding filters narrows the result.
 */
export async function searchPublicProfiles(
  db: Executor,
  viewerId: string,
  filters: PeopleFilters,
): Promise<{ items: PersonSummary[]; total: number }> {
  const conditions: (SQL | undefined)[] = [
    eq(userProfile.isPublic, true),
    // Blocked people (either way) do not appear to each other.
    notBlockedWith(viewerId, userProfile.userId),
  ];
  if (filters.q) {
    conditions.push(
      or(
        containsText(user.name, filters.q),
        containsText(userProfile.username, filters.q),
        containsText(userProfile.headline, filters.q),
      ),
    );
  }
  for (const name of filters.skills) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(userSkill)
          .where(and(eq(userSkill.userId, userProfile.userId), eq(userSkill.name, name))),
      ),
    );
  }
  for (const name of filters.interests) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(userInterest)
          .where(and(eq(userInterest.userId, userProfile.userId), eq(userInterest.name, name))),
      ),
    );
  }
  const where = and(...conditions);

  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        userId: userProfile.userId,
        username: userProfile.username,
        name: user.name,
        image: user.image,
        headline: userProfile.headline,
        location: userProfile.location,
      })
      .from(userProfile)
      .innerJoin(user, eq(user.id, userProfile.userId))
      .where(where)
      .orderBy(asc(user.name), asc(userProfile.userId))
      .limit(filters.pageSize)
      .offset(pageOffset(filters.page, filters.pageSize)),
    db
      .select({ total: count() })
      .from(userProfile)
      .innerJoin(user, eq(user.id, userProfile.userId))
      .where(where),
  ]);

  const ids = rows.map((r) => r.userId);
  const [skills, interests] =
    ids.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select({ userId: userSkill.userId, name: userSkill.name })
            .from(userSkill)
            .where(inArray(userSkill.userId, ids))
            .orderBy(asc(userSkill.name)),
          db
            .select({ userId: userInterest.userId, name: userInterest.name })
            .from(userInterest)
            .where(inArray(userInterest.userId, ids))
            .orderBy(asc(userInterest.name)),
        ]);

  const group = (list: { userId: string; name: string }[], id: string) =>
    list.filter((t) => t.userId === id).map((t) => t.name);

  return {
    items: rows.map((r) => ({
      ...r,
      skills: group(skills, r.userId),
      interests: group(interests, r.userId),
    })),
    total: totalRow?.total ?? 0,
  };
}
