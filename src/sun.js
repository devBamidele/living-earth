// Subsolar point (where the Sun is directly overhead) for a given UTC time.
//
// Uses the NOAA "General Solar Position" equations (based on Jean Meeus,
// Astronomical Algorithms), accurate to about 0.01° in declination and a few
// seconds in the equation of time for years 1950–2050 — far below a pixel here.
// test/sun.test.mjs checks this against astropy for several dates.

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** @param {Date} date @returns {{lat:number, lon:number, declination:number, equationOfTime:number}} */
export function subsolarPoint(date = new Date()) {
  // Julian centuries since J2000.0 (2000-01-01 12:00 TT). UTC is used for TT;
  // the ~70 s difference moves the Sun by ~0.0008°, so it's ignored.
  const jd = date.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;

  // Geometric mean longitude and mean anomaly of the Sun (degrees).
  const L0 = mod360(280.46646 + T * (36000.76983 + T * 0.0003032));
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  // Eccentricity of Earth's orbit.
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  // Equation of centre: correction from mean to true anomaly.
  const Mr = M * RAD;
  const C =
    Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mr) * 0.000289;

  // Apparent longitude: true longitude corrected for nutation and aberration.
  const omega = (125.04 - 1934.136 * T) * RAD;
  const lambda = (L0 + C - 0.00569 - 0.00478 * Math.sin(omega)) * RAD;

  // Obliquity of the ecliptic (mean, then corrected for nutation).
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * RAD;

  // Solar declination = latitude of the subsolar point.
  const declination = Math.asin(Math.sin(eps) * Math.sin(lambda)) * DEG;

  // Equation of time (minutes): how far apparent solar time runs ahead of
  // mean solar time, from orbital eccentricity + axial tilt.
  const y = Math.tan(eps / 2) ** 2;
  const L0r = L0 * RAD;
  const equationOfTime =
    4 * DEG *
    (y * Math.sin(2 * L0r) -
      2 * e * Math.sin(Mr) +
      4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) -
      0.5 * y * y * Math.sin(4 * L0r) -
      1.25 * e * e * Math.sin(2 * Mr));

  // Subsolar longitude: the Sun is over the meridian where apparent solar time
  // is 12:00. Earth turns 15°/hour, westward from Greenwich after 12:00 UTC.
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600 + date.getUTCMilliseconds() / 3.6e6;
  const lon = wrap180(-15 * (utcHours - 12 + equationOfTime / 60));

  return { lat: declination, lon, declination, equationOfTime };
}

function mod360(x) {
  return ((x % 360) + 360) % 360;
}
function wrap180(x) {
  return ((((x + 180) % 360) + 360) % 360) - 180;
}
