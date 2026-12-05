"""Generate test/sun-reference.json with astropy as an independent reference.

The subsolar point is the Sun's apparent direction expressed in the
Earth-fixed ITRS frame: its latitude/longitude. Run once (needs network the
first time for IERS tables):

  .venv/bin/pip install astropy
  .venv/bin/python -I test/make-sun-reference.py
"""
import json
import os

from astropy.coordinates import ITRS, get_sun
from astropy.time import Time
import astropy.units as u

DATES = [
    "2024-03-20T03:06:00Z",  # March equinox
    "2024-06-20T20:51:00Z",  # June solstice
    "2024-09-22T12:44:00Z",  # September equinox
    "2024-12-21T09:20:00Z",  # December solstice
    "2025-02-11T12:00:00Z",  # equation of time near its minimum (~ -14 min)
    "2025-11-03T12:00:00Z",  # equation of time near its maximum (~ +16 min)
    "2026-07-04T00:00:00Z",
    "2026-12-05T21:00:00Z",
    "2030-01-01T06:30:00Z",
]

out = []
for d in DATES:
    t = Time(d.replace("Z", ""), scale="utc")
    sun = get_sun(t).transform_to(ITRS(obstime=t))
    sph = sun.spherical
    lon = ((sph.lon.to(u.deg).value + 180) % 360) - 180
    out.append({"date": d, "lat": round(sph.lat.to(u.deg).value, 4), "lon": round(lon, 4)})
    print(out[-1])

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sun-reference.json")
with open(path, "w") as f:
    json.dump({"source": "astropy get_sun -> ITRS", "points": out}, f, indent=2)
print("wrote", path)
