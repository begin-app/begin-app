import type { DiscoveryScope, DiscoverySort } from '@begin/validators';
import { createStore } from 'zustand/vanilla';

/** "I need [someone who designs]" options and the skill words each one matches. */
export const NEEDS = [
  {
    key: 'design',
    label: 'someone who designs',
    verb: 'designs',
    words: ['design', 'figma', 'ui', 'ux', 'brand', 'motion', 'illustration'],
  },
  {
    key: 'code',
    label: 'someone who codes',
    verb: 'codes',
    words: [
      'code',
      'dev',
      'react',
      'python',
      'node',
      'typescript',
      'javascript',
      'engineer',
      'backend',
      'frontend',
      'web',
      'app',
    ],
  },
  {
    key: 'write',
    label: 'someone who writes',
    verb: 'writes',
    words: ['writ', 'content', 'copy', 'blog', 'editing'],
  },
  {
    key: 'film',
    label: 'someone who films',
    verb: 'films',
    words: ['film', 'video', 'photo', 'camera', 'edit'],
  },
  {
    key: 'hardware',
    label: 'someone who builds hardware',
    verb: 'builds hardware',
    words: ['hardware', 'arduino', 'electronic', 'iot', 'sensor', 'robot'],
  },
  {
    key: 'research',
    label: 'someone who researches',
    verb: 'researches',
    words: ['research', 'data', 'analysis', 'ml', 'survey'],
  },
  {
    key: 'growth',
    label: 'someone who grows things',
    verb: 'grows things',
    words: ['market', 'growth', 'sales', 'outreach', 'community', 'pitch'],
  },
] as const;

export type NeedKey = (typeof NEEDS)[number]['key'];
export const HOUR_OPTIONS = [1, 2, 3, 5, 8] as const;
export const BUILDINGS = ['hostel', 'library', 'canteen', 'lab'] as const;
export type BuildingKey = (typeof BUILDINGS)[number];

export interface PeopleState {
  need: NeedKey;
  /** `idea` for "my idea", otherwise a venture id. */
  forVenture: string;
  hours: number;
  view: 'five' | 'map';
  building: BuildingKey;
  /** Where to look; `auto` lets the server pick the closest area the person set up. */
  scope: DiscoveryScope | 'auto';
  /** Null uses the radius saved in discovery settings. */
  radiusKm: number | null;
  skills: string[];
  interests: string[];
  teammates: boolean;
  ventures: boolean;
  sort: DiscoverySort;
  setDiscovery: (
    patch: Partial<
      Pick<
        PeopleState,
        'scope' | 'radiusKm' | 'skills' | 'interests' | 'teammates' | 'ventures' | 'sort'
      >
    >,
  ) => void;
  setNeed: (need: NeedKey) => void;
  setForVenture: (id: string) => void;
  setHours: (hours: number) => void;
  setView: (view: 'five' | 'map') => void;
  setBuilding: (building: BuildingKey) => void;
}

/** The "Today's table" sentence, discovery filters and the selected People view and building. */
export function createPeopleStore() {
  return createStore<PeopleState>()((set) => ({
    need: 'design',
    forVenture: 'idea',
    hours: 3,
    view: 'five',
    building: 'canteen',
    scope: 'auto',
    radiusKm: null,
    skills: [],
    interests: [],
    teammates: false,
    ventures: false,
    sort: 'relevance',
    setDiscovery: (patch) => {
      set(patch);
    },
    setNeed: (need) => {
      set({ need });
    },
    setForVenture: (forVenture) => {
      set({ forVenture });
    },
    setHours: (hours) => {
      set({ hours });
    },
    setView: (view) => {
      set({ view });
    },
    setBuilding: (building) => {
      set({ building });
    },
  }));
}

export type PeopleStore = ReturnType<typeof createPeopleStore>;
