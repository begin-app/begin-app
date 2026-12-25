import type { Database } from '@begin/db';
import { parseCsv, type SearchPeopleQuery } from '@begin/validators';
import { buildPageMeta, type Page } from '../../lib/pagination';
import { getProfileByUserId } from '../profiles/profiles.service';
import type { ProfileView } from '../profiles/profiles.types';
import * as repo from './people.repository';
import type { PersonSummary } from './people.types';

export async function searchPeople(
  db: Database,
  viewerId: string,
  query: SearchPeopleQuery,
): Promise<Page<PersonSummary>> {
  const { items, total } = await repo.searchPublicProfiles(db, viewerId, {
    q: query.q,
    skills: parseCsv(query.skills),
    interests: parseCsv(query.interests),
    page: query.page,
    pageSize: query.pageSize,
  });
  return { items, meta: buildPageMeta(query.page, query.pageSize, total) };
}

export function getPerson(db: Database, viewerId: string, userId: string): Promise<ProfileView> {
  return getProfileByUserId(db, viewerId, userId);
}
