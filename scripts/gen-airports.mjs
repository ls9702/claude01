/**
 * 공항 코드 → 좌표 표를 만든다: `node scripts/gen-airports.mjs <airports.json>`
 *
 * 원본은 OurAirports(퍼블릭 도메인)의 airports.csv를 JSON으로 옮긴 것이고, npm의
 * `airports-json` 패키지에 그대로 들어 있다. 의존성으로 두지 않는다 — 4MB 가운데
 * 쓰는 것은 정기편이 다니는 공항의 코드와 좌표뿐이다. 아시아·오세아니아는 전부,
 * 나머지는 큰 공항만 담는다: 표는 첫 화면의 번들에 실린다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'map', 'airportTable.ts');

const rows = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  .filter((row) => row.scheduled_service === 'yes' && /^[A-Z]{3}$/.test(row.iata_code))
  .filter((row) => row.type === 'large_airport' || ['AS', 'OC'].includes(row.continent))
  .map((row) => [row.iata_code, Number(row.latitude_deg), Number(row.longitude_deg)])
  .filter(([, lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng))
  .sort(([a], [b]) => (a < b ? -1 : 1));

// 소수 셋째 자리면 110m다. 공항 하나를 가리키기에 넉넉하다.
const table = rows.map(([code, lat, lng]) => `${code}${+lat.toFixed(3)},${+lng.toFixed(3)}`).join(' ');
writeFileSync(
  OUT,
  `// scripts/gen-airports.mjs가 만든다. 손으로 고치지 않는다. 원본: OurAirports(퍼블릭 도메인).\n` +
    `export const AIRPORT_TABLE =\n  '${table}';\n`,
);
console.log(`공항 ${rows.length}곳, ${table.length}자`);
