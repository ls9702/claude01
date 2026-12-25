import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// vitest runs under `node`, where `localStorage` does not exist — and this
// module reads one at *import* time to seed the store. `vi.hoisted` runs before
// the import graph is evaluated, so the stand-in is already in place by then.
vi.hoisted(() => {
  const memory = new Map<string, string>();
  const stub: Storage = {
    get length() {
      return memory.size;
    },
    clear: () => memory.clear(),
    getItem: (key: string) => memory.get(key) ?? null,
    key: (index: number) => [...memory.keys()][index] ?? null,
    removeItem: (key: string) => {
      memory.delete(key);
    },
    setItem: (key: string, value: string) => {
      memory.set(key, String(value));
    },
  };
  (globalThis as { localStorage?: Storage }).localStorage = stub;
});

import {
  PROFILES,
  PROFILE_IDS,
  getActiveProfileId,
  isProfileId,
  loadProfile,
  saveProfile,
  useProfileStore,
} from './profile';

const KEY = 'trip-board/profile';

beforeEach(() => {
  localStorage.clear();
  useProfileStore.setState({ profileId: null });
});

describe('PROFILES', () => {
  it('여덟 자리이고, 처음 둘은 M13부터의 두 사람 그대로다', () => {
    // 서버의 `TB_PROFILE_IDS`와 같아야 한다 — 한쪽만 늘리면 그 사람의 대화가 400이다.
    expect(PROFILE_IDS).toEqual(['song', 'hoyabom', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
    const php = readFileSync('server/site.php', 'utf8').match(/TB_PROFILE_IDS = \[(.*?)\]/)?.[1];
    expect(php?.match(/[a-z0-9]+/g)).toEqual([...PROFILE_IDS]);
    expect(PROFILES.song).toEqual({
      id: 'song',
      label: 'songlee',
      initials: 'S',
      colorToken: 'sky',
    });
    expect(PROFILES.hoyabom).toEqual({
      id: 'hoyabom',
      label: 'hoyabom',
      initials: 'HB',
      colorToken: 'rose',
    });
  });

  it('자리마다 색이 다르다 — 첫 글자가 같은 두 사람을 가르는 것은 색뿐이다', () => {
    expect(new Set(PROFILE_IDS.map((id) => PROFILES[id].colorToken)).size).toBe(PROFILE_IDS.length);
  });
});

describe('isProfileId', () => {
  it('accepts the known ids', () => {
    expect(isProfileId('song')).toBe(true);
    expect(isProfileId('hoyabom')).toBe(true);
  });

  it('rejects everything else', () => {
    for (const value of ['', 'SONG', 'songlee', 'hoya', 'p1', 'p9', 'P3', null, undefined, 3, {}, ['song']]) {
      expect(isProfileId(value)).toBe(false);
    }
  });
});

describe('loadProfile', () => {
  it('returns null when nothing was ever chosen', () => {
    expect(loadProfile()).toBeNull();
  });

  it('reads back what saveProfile wrote', () => {
    saveProfile('hoyabom');
    expect(localStorage.getItem(KEY)).toBe('"hoyabom"');
    expect(loadProfile()).toBe('hoyabom');
  });

  it('also reads a bare (non-JSON) id — a hand-seeded devtools/e2e entry', () => {
    localStorage.setItem(KEY, 'song');
    expect(loadProfile()).toBe('song');
  });

  it('reads an unknown value as "not chosen yet"', () => {
    for (const raw of ['"nobody"', 'nobody', '42', '{"id":"song"}', '{oops', '']) {
      localStorage.setItem(KEY, raw);
      expect(loadProfile()).toBeNull();
    }
  });
});

describe('useProfileStore', () => {
  it('setProfile persists the choice and exposes it to the store getter', () => {
    useProfileStore.getState().setProfile('song');

    expect(useProfileStore.getState().profileId).toBe('song');
    expect(getActiveProfileId()).toBe('song');
    expect(loadProfile()).toBe('song');
  });

  it('switching replaces the stored choice', () => {
    useProfileStore.getState().setProfile('song');
    useProfileStore.getState().setProfile('hoyabom');

    expect(getActiveProfileId()).toBe('hoyabom');
    expect(loadProfile()).toBe('hoyabom');
  });

  it('reads null while no one has picked', () => {
    expect(getActiveProfileId()).toBeNull();
  });
});
