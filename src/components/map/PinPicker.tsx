import { useCallback, useEffect, useState } from 'react';
import { MapContainer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPoint } from '../../types/models';
import { formatLatLng, pinAddress } from '../../utils/geo';
import Icon from '../common/Icon';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../common/formStyles';
import MapModal from './MapModal';
import MapReady from './MapReady';
import SmallMap from './SmallMap';
import { DESTINATION_ZOOM, OsmTiles, SEOUL_CENTER, SEOUL_ZOOM } from './mapBase';

interface PinPickerProps {
  /** The card's current location, if any — where the picker opens. */
  initial?: GeoPoint;
  /**
   * Where to open when the card has none: the trip's 목적지 (M12).
   *
   * A trip to 오사카 used to start every hand-dropped pin over Seoul, which is
   * a pan across a continent before the first useful gesture.
   */
  fallback?: GeoPoint;
  onPick: (point: GeoPoint) => void;
  onClose: () => void;
}

/** Zoom used when the card already has a location to fine-tune. */
const REFINE_ZOOM = 16;

interface CenterProbeProps {
  onMove: (lat: number, lng: number) => void;
}

/** Reports the map's center while it is being panned. */
function CenterProbe({ onMove }: CenterProbeProps) {
  const map = useMap();

  useEffect(() => {
    const emit = () => {
      const center = map.getCenter();
      onMove(center.lat, center.lng);
    };
    emit();
    map.on('move', emit);
    map.on('zoom', emit);
    return () => {
      map.off('move', emit);
      map.off('zoom', emit);
    };
  }, [map, onMove]);

  return null;
}

/**
 * Drops a pin by hand: a crosshair nailed to the middle of the screen while the
 * map slides underneath it.
 *
 * The chosen point is labelled with its own coordinates rather than a
 * reverse-geocoded address — one more Nominatim round trip per pin is not worth
 * it, and "35.6595, 139.7005" is honest about what the user actually picked.
 */
export default function PinPicker({ initial, fallback, onPick, onClose }: PinPickerProps) {
  // 카드 위치 → 여행 목적지 → 서울.
  const opening = initial ?? fallback;
  const start: [number, number] = opening ? [opening.lat, opening.lng] : SEOUL_CENTER;
  const startZoom = initial ? REFINE_ZOOM : fallback ? DESTINATION_ZOOM : SEOUL_ZOOM;
  const [center, setCenter] = useState<{ lat: number; lng: number }>({
    lat: start[0],
    lng: start[1],
  });
  const [size, setSize] = useState({ x: 0, y: 0 });

  const onMove = useCallback((lat: number, lng: number) => setCenter({ lat, lng }), []);
  const onSize = useCallback((next: { x: number; y: number }) => {
    setSize((current) => (current.x === next.x && current.y === next.y ? current : next));
  }, []);

  const confirm = () =>
    onPick({ lat: center.lat, lng: center.lng, address: pinAddress(center.lat, center.lng) });

  return (
    <MapModal
      title="지도에서 선택"
      onClose={onClose}
      variant="full"
      testId="pin-picker"
      footer={
        <div className="flex items-center gap-2">
          <span
            data-testid="pin-picker-center"
            data-lat={center.lat}
            data-lng={center.lng}
            className="flex min-w-0 flex-1 items-center gap-1 truncate text-label font-normal tabular-nums text-ink-muted"
          >
            <Icon name="pin" size={16} />
            {formatLatLng(center.lat, center.lng)}
          </span>
          <button
            type="button"
            data-testid="pin-picker-cancel"
            onClick={onClose}
            className={SECONDARY_BUTTON_CLASS}
          >
            취소
          </button>
          <button
            type="button"
            data-testid="pin-picker-confirm"
            onClick={confirm}
            className={PRIMARY_BUTTON_CLASS}
          >
            이 위치로 설정
          </button>
        </div>
      }
    >
      <div
        data-testid="pin-picker-map"
        data-ready={size.x > 0 && size.y > 0}
        className="absolute inset-0 isolate"
      >
        <SmallMap
          center={center}
          zoom={startZoom}
          gestures="greedy"
          onCenter={onMove}
          onSize={onSize}
        >
          <MapContainer
            // 구글이 뒤늦게 물러났다면 사람이 옮겨 둔 자리에서 이어진다.
            center={[center.lat, center.lng]}
            zoom={startZoom}
            scrollWheelZoom
            className="h-full w-full"
          >
            <OsmTiles />
            <MapReady onSize={onSize} />
            <CenterProbe onMove={onMove} />
          </MapContainer>
        </SmallMap>

        {/* The pin never moves; the map does. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center"
        >
          {/* 24칸 그림의 뾰족한 끝이 아래에서 1.5칸 위에 있다 — 그 끝이 정확히
              화면 한가운데(저장될 자리)에 오게 올린다. */}
          <span className="-translate-y-[10.5px] text-now drop-shadow-[0_1px_1px_rgba(255,255,255,0.9)]">
            <Icon name="pin" size={24} filled />
          </span>
        </div>

        <p className="pointer-events-none absolute inset-x-0 top-3 z-[500] text-center text-micro font-normal text-ink">
          <span className="rounded-full bg-surface/90 px-3 py-1 shadow-raise">
            지도를 움직여 원하는 위치를 가운데에 두세요
          </span>
        </p>
      </div>
    </MapModal>
  );
}
