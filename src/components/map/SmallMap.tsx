import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useGoogleMapsKeyStore } from '../../map/gmapsKey';
import {
  GOOGLE_MAP_ID,
  googleMarkerLibrary,
  latLngValue,
  loadGoogleMaps,
  onGoogleAuthFailure,
  type GoogleMarker,
} from '../../map/googleLoader';

interface SmallMapProps {
  /** 처음 앉을 자리와 배율. 그 뒤로는 사람이 옮긴다. */
  center: { lat: number; lng: number };
  zoom: number;
  /**
   * `greedy`는 한 손가락과 휠이 지도를 움직인다. `cooperative`는 그 둘을 감싼
   * 화면의 스크롤에 양보하고 두 손가락과 ＋/− 버튼만 받는다.
   */
  gestures: 'greedy' | 'cooperative';
  /** `center`에 세울 핀. */
  pin?: () => HTMLElement;
  /** 지도가 움직일 때마다 한가운데의 좌표를 알린다. */
  onCenter?: (lat: number, lng: number) => void;
  /** 지도가 서서 크기가 생기면(그리고 바뀌면). 아직 없으면 `0 × 0`. */
  onSize: (size: { x: number; y: number }) => void;
  /** 구글을 쓸 수 없는 기기의 Leaflet 지도. */
  children: ReactNode;
}

/**
 * 카드 안의 작은 지도 — 「지도에서 선택」과 「위치 확인」이 나눠 쓴다.
 *
 * 구글로 그리되, 키가 없거나 구글을 못 띄우면 말없이 `children`(Leaflet)을
 * 세운다. 엔진은 **여는 순간**의 키로 정한다: 핀을 옮기는 도중에 부트스트랩의
 * 키가 도착했다고 손 밑의 지도가 바뀌면 안 된다.
 */
export default function SmallMap({
  center,
  zoom,
  gestures,
  pin,
  onCenter,
  onSize,
  children,
}: SmallMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  /** 구글로 그릴 키. 실패하면 비우고, 비면 Leaflet이다. */
  const [apiKey, setApiKey] = useState(() => useGoogleMapsKeyStore.getState().key);

  useEffect(() => {
    if (!apiKey) return;

    let cancelled = false;
    let marker: GoogleMarker | null = null;
    let observer: ResizeObserver | null = null;
    let moves: { remove: () => void } | null = null;

    const giveUp = () => {
      if (cancelled) return;
      // 다음 지도가 제 크기를 말할 때까지는 준비된 것이 아니다.
      onSize({ x: 0, y: 0 });
      setApiKey(null);
    };
    const stopListening = onGoogleAuthFailure(giveUp);

    void loadGoogleMaps(apiKey)
      .then(async (maps) => {
        const markerLib = pin ? await googleMarkerLibrary(maps) : null;
        const container = containerRef.current;
        if (cancelled || !container) return;

        const map = new maps.Map(container, {
          center,
          zoom,
          mapId: GOOGLE_MAP_ID,
          gestureHandling: gestures,
          zoomControl: true,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          clickableIcons: false,
        });

        if (onCenter) {
          moves = map.addListener('center_changed', () => {
            const now = map.getCenter?.();
            const lat = latLngValue(now?.lat);
            const lng = latLngValue(now?.lng);
            if (Number.isFinite(lat) && Number.isFinite(lng)) onCenter(lat, lng);
          });
        }
        if (pin && markerLib) {
          marker = new markerLib.AdvancedMarkerElement({ map, position: center, content: pin() });
        }

        observer = new ResizeObserver(() => {
          maps.event?.trigger?.(map, 'resize');
          onSize({ x: container.clientWidth, y: container.clientHeight });
        });
        observer.observe(container);
      })
      .catch(giveUp);

    return () => {
      cancelled = true;
      stopListening();
      observer?.disconnect();
      moves?.remove();
      if (marker) marker.map = null;
    };
    // 지도는 한 번만 세운다 — `center`는 시작점일 뿐이고, 따라가면 방금 사람이
    // 옮긴 지도를 되돌려 놓게 된다.
  }, [apiKey]);

  if (!apiKey) return <>{children}</>;

  return (
    <div
      ref={containerRef}
      data-testid="small-google-map"
      data-gestures={gestures}
      className="isolate h-full w-full bg-sunken"
    />
  );
}
