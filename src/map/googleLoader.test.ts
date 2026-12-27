import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_MAP_ID,
  googleMarkerLibrary,
  googlePlacesLibrary,
  latLngValue,
  loadGoogleMaps,
  onGoogleAuthFailure,
  resetGoogleLoaderForTests,
  type GoogleMapsApi,
} from './googleLoader';

/** 우리가 만지는 표면만 든 최소한의 가짜 — e2e의 그것과 같은 계약. */
function fakeMaps(extra: Partial<GoogleMapsApi> = {}): GoogleMapsApi {
  return {
    Map: class {
      fitBounds() {}
      setCenter() {}
      setZoom() {}
    } as unknown as GoogleMapsApi['Map'],
    Polyline: class {
      setMap() {}
    } as unknown as GoogleMapsApi['Polyline'],
    LatLngBounds: class {
      extend() {
        return this;
      }
    } as unknown as GoogleMapsApi['LatLngBounds'],
    ...extra,
  };
}

beforeEach(() => {
  resetGoogleLoaderForTests();
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
  resetGoogleLoaderForTests();
});

describe('latLngValue', () => {
  it('구글의 두 가지 좌표 모양을 다 읽는다', () => {
    expect(latLngValue(35.6)).toBe(35.6);
    expect(latLngValue(() => 35.6)).toBe(35.6);
    expect(Number.isNaN(latLngValue(undefined))).toBe(true);
  });
});

describe('loadGoogleMaps', () => {
  it('창에 가짜가 심겨 있으면 그것을 쓴다 — e2e가 서는 이음매', async () => {
    const maps = fakeMaps();
    (globalThis as { window?: unknown }).window = { __tripBoardFakeGoogle: { maps } };
    await expect(loadGoogleMaps('any-key')).resolves.toBe(maps);
  });

  it('가짜가 있으면 키가 비어 있어도 상관없다 — 스크립트를 부르지 않으니까', async () => {
    const maps = fakeMaps();
    (globalThis as { window?: unknown }).window = { __tripBoardFakeGoogle: { maps } };
    await expect(loadGoogleMaps('')).resolves.toBe(maps);
  });

  it('키가 없으면 거절한다 — 화면은 OSM으로 돌아간다', async () => {
    await expect(loadGoogleMaps('   ')).rejects.toThrow();
  });

  it('document가 없는 곳(서버·테스트)에서는 조용히 거절한다', async () => {
    await expect(loadGoogleMaps('some-key')).rejects.toThrow();
  });
});

describe('구글이 키를 거절했을 때', () => {
  interface Scope {
    google?: { maps?: GoogleMapsApi };
    __tripBoardGmapsReady?: () => void;
    gm_authFailure?: () => void;
  }

  /** 스크립트 태그만 받아 두는 창. 언제 실렸다고 말할지는 시험이 정한다. */
  function browser(): { scope: Scope; scripts: unknown[] } {
    const scope: Scope = {};
    const scripts: unknown[] = [];
    (globalThis as { window?: unknown }).window = scope;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ remove: () => undefined }),
      head: { appendChild: (script: unknown) => scripts.push(script) },
    };
    return { scope, scripts };
  }

  it('다 실린 뒤의 거절을 듣는 화면에 알리고, 그 뒤로는 곧바로 거절한다', async () => {
    const { scope, scripts } = browser();
    const loading = loadGoogleMaps('rejected-key');
    scope.google = { maps: fakeMaps() };
    scope.__tripBoardGmapsReady?.();
    // 스크립트는 멀쩡히 내려온다 — 약속만 보면 성공이다.
    await expect(loading).resolves.toBe(scope.google.maps);

    const heard = vi.fn();
    const gone = vi.fn();
    onGoogleAuthFailure(heard);
    onGoogleAuthFailure(gone)();
    scope.gm_authFailure?.();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(gone).not.toHaveBeenCalled();

    // `google.maps`는 그대로 있지만 다시 내주면 회색 지도가 또 뜬다.
    await expect(loadGoogleMaps('rejected-key')).rejects.toThrow('auth');
    await expect(loadGoogleMaps('new-key')).rejects.toThrow('auth');
    expect(scripts).toHaveLength(1);
  });

  it('실리기 전에 거절당하면 기다리던 약속이 끝난다', async () => {
    const { scope } = browser();
    const loading = loadGoogleMaps('rejected-key');
    scope.gm_authFailure?.();
    await expect(loading).rejects.toThrow('auth');
  });

  it('네트워크 실패는 거절이 아니다 — 다음에 다시 시도한다', async () => {
    const { scripts } = browser();
    const loading = loadGoogleMaps('key');
    (scripts[0] as { onerror: () => void }).onerror();
    await expect(loading).rejects.toThrow('failed to load');

    void loadGoogleMaps('key').catch(() => undefined);
    expect(scripts).toHaveLength(2);
  });

  it('답이 없으면 15초 뒤에 물러나고, 늦게 실린 스크립트는 다음 지도가 쓴다', async () => {
    vi.useFakeTimers();
    try {
      const { scope, scripts } = browser();
      const tired = expect(loadGoogleMaps('key')).rejects.toThrow('too slow');
      await vi.advanceTimersByTimeAsync(15_000);
      await tired;

      const next = loadGoogleMaps('key');
      scope.google = { maps: fakeMaps() };
      scope.__tripBoardGmapsReady?.();
      await expect(next).resolves.toBe(scope.google.maps);
      expect(scripts).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('라이브러리 집기', () => {
  it('importLibrary가 있으면 그걸 쓴다', async () => {
    const marker = { AdvancedMarkerElement: class {} };
    const places = { Place: { searchByText: () => Promise.resolve({ places: [] }) } };
    const maps = fakeMaps({
      importLibrary: (name: string) =>
        Promise.resolve(name === 'marker' ? marker : name === 'places' ? places : {}),
    });
    expect(await googleMarkerLibrary(maps)).toBe(marker);
    expect(await googlePlacesLibrary(maps)).toBe(places);
  });

  it('importLibrary가 없으면 네임스페이스에서 집는다', async () => {
    const marker = { AdvancedMarkerElement: class {} } as never;
    const places = { Place: { searchByText: () => Promise.resolve({ places: [] }) } };
    const maps = fakeMaps({ marker, places });
    expect(await googleMarkerLibrary(maps)).toBe(marker);
    expect(await googlePlacesLibrary(maps)).toBe(places);
  });

  it('둘 다 없으면 실패한다', async () => {
    const maps = fakeMaps();
    await expect(googleMarkerLibrary(maps)).rejects.toThrow();
    await expect(googlePlacesLibrary(maps)).rejects.toThrow();
  });
});

describe('GOOGLE_MAP_ID', () => {
  it('AdvancedMarker가 붙을 수 있는 map id를 들고 있다', () => {
    // 이 상수가 빈 문자열이 되면 핀이 통째로 사라진다 — 조용히.
    expect(GOOGLE_MAP_ID.length).toBeGreaterThan(0);
  });
});
