// node test/sun.test.mjs
// Compares src/sun.js against astropy reference points (test/sun-reference.json).
import { readFileSync } from 'node:fs';
import { subsolarPoint } from '../src/sun.js';

const ref = JSON.parse(readFileSync(new URL('./sun-reference.json', import.meta.url)));
const TOL = 0.05; // degrees (~5.5 km on the ground; ~0.1 px at home zoom)
let fail = 0;
for (const p of ref.points) {
  const s = subsolarPoint(new Date(p.date));
  const dLat = Math.abs(s.lat - p.lat);
  const dLon = Math.abs(((s.lon - p.lon + 540) % 360) - 180);
  const ok = dLat <= TOL && dLon <= TOL;
  if (!ok) fail++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${p.date}  ours ${s.lat.toFixed(3)}, ${s.lon.toFixed(3)}  ref ${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}  Δ ${dLat.toFixed(4)}°, ${dLon.toFixed(4)}°  EoT ${s.equationOfTime.toFixed(2)} min`
  );
}
console.log(fail ? `${fail} failed` : `all ${ref.points.length} passed (tolerance ${TOL}°)`);
process.exit(fail ? 1 : 0);
