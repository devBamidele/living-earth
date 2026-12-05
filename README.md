# Living Earth

An interactive 3D Earth for your macOS desktop. The day/night line follows the real sun, city lights come on at dusk, clouds drift slowly, and pins and a small corner label show the local time and weather. When you turn on interaction you can drag, zoom and fly anywhere. Leave it alone for 30 s and it eases back to Lagos.

Built with three.js 0.187 (MIT), NASA imagery and Open-Meteo. No API keys.

## Setup

```bash
./install.sh
```

The script does four things:

1. **Downloads and builds textures** with `scripts/fetch-assets.sh`. It checks file sizes and SHA-256 hashes (pinned in `scripts/assets.sha256`) and needs about 390 MB of one-time downloads (12 monthly Blue Marble mosaics).
2. **Creates `config.js`** from `config.example.js`, if you don't have one yet.
3. **Copies the site to `~/Library/Application Support/Living Earth`.** A launchd agent then serves it at `http://localhost:8763`, bound to 127.0.0.1 only, and starts it at login.
4. **Adds the URL to Plash.**

Re-run `./install.sh` after you edit `config.js` or the code. To update the open wallpaper without re-installing, run `open -g plash:reload`.

`./uninstall.sh` removes the agent, the installed copy and the log. Then delete "Living Earth" from Plash's website list.

**Why a server instead of a local folder?** WebKit (the engine Plash uses) has two `file://` restrictions, both tested on this Mac (macOS 26.6):

- It refuses to upload local images to WebGL (`SecurityError: The operation is insecure`).
- It won't load ES module files.

Loaded from localhost, everything works.

## Plash setup

- **Plash version:** this Mac has the direct-download build 2.17.2, signed by its developer and notarized by Apple. The App Store build (2.17.5, free, updates itself) works the same.
- **Plash › Settings:** pick a keyboard shortcut for **Toggle Browsing Mode**. Optional settings:
  - **Show on all Spaces**
  - **Extend below menu bar**, for the globe behind a transparent menu bar
- **"Deactivate while on battery":** leave this off unless you want the globe to disappear on battery. The idle cost is low; see Performance.

## Interacting

Plash passes clicks through to your desktop unless **Browsing Mode** is on. Outside that mode the globe gets no mouse events at all, not even hover. To interact, toggle Browsing Mode with your shortcut, the Plash menu, or `open -g plash:toggle-browsing-mode`.

| Action | Input |
|---|---|
| Rotate | drag (has inertia) |
| Zoom | scroll wheel or two-finger scroll. Zooms toward the cursor. |
| Fly to a point | double-click |
| Pin name and local time | hover a pin, or click it to keep the tooltip open |
| Home view | `H` |
| Auto-rotation on/off | `R` |
| Back to ambient | do nothing for `idleTimeout` seconds (default 30) |

Limitations:

- **Desktop icons and widgets** are drawn on top of the globe.
- **Windows** cover it.
- **Pinch:** Plash uses it for its own page magnification, so it may not reach the globe. See "Verified vs untested".
- **Right-click:** the page blocks the context menu (no visible web UI), which also hides Plash's back/reload menu. Reload from the Plash menu-bar icon instead.

## Config (`config.js`)

| Key | Default | Meaning |
|---|---|---|
| `location` | Lagos, `Africa/Lagos` | Home view and label: `{ name, lat, lon, timeZone }` |
| `pins` | Lagos, Abuja | `[{ name, lat, lon, timeZone }]`. Time zones are IANA names. |
| `ambient.motion` | `'drift'` | `'drift'` sways gently around home, `'rotate'` turns slowly and continuously, `'none'` stays still |
| `ambient.rotationSpeed` | `1.5` | Degrees per minute, for `'rotate'` |
| `ambient.driftAmplitude` / `driftPeriod` | `8` / `15` | Degrees either side / minutes per sway, for `'drift'` |
| `idleTimeout` | `30` | Seconds without input before easing home |
| `homeSize` | `0.78` | How much of the screen height the globe fills at home |
| `label.show`, `corner`, `insetX`, `insetY` | `true`, `'bottom-left'`, `36`, `104` | Corner label. The 104 px inset clears a bottom Dock. |
| `weather.enabled`, `units`, `refreshMinutes` | `true`, `'celsius'`, `15` | Open-Meteo, cached in localStorage |
| `clouds.enabled`, `driftDegreesPerHour` | `true`, `0.6` | Cloud layer |
| `detail.enabled` | `true` | Streams sharp NASA tiles when zoomed in (needs network). `?detail=0` turns it off for testing. |
| `performanceMode` | `false` | Switches to 4K textures, removes cloud shadows, caps idle at 5 fps and the pixel ratio at 1.5 |
| `idleFps` | `10` | Frame rate when idle |
| `maxPixelRatio` | `2` | Render resolution cap |
| `antialias` | `false` | Smooths the globe's outer edge. Off by default: measured 170 MB less memory, and the difference is only visible magnified. |

URL parameters, for testing:

- `?debug=1` shows an overlay with fps, CPU frame time, draw calls, texture memory and render mode.
- `?perf=1` forces performance mode.
- `?aa=1` turns anti-aliasing on, for comparison.
- `?time=2026-06-21T12:00Z` renders the sun for a fixed moment.

## How it works

- **Sun.** `src/sun.js` computes the subsolar point with the NOAA solar position equations (declination + equation of time, commented in the code). `test/sun.test.mjs` compares it with astropy at 9 dates: the maximum error is 0.014°, about 1.5 km on the ground. It updates every minute.
- **Seasons.** The day map is Blue Marble for the current month: snow cover, ice and vegetation follow the season. It switches automatically when the month changes.
- **Earth shader.** It blends NASA Blue Marble (day) into Black Marble 2016 (night lights) over a soft band of about 13° at the terminator. It adds a narrow warm twilight tint, a sun glint on water only (using a mask rasterised from Natural Earth coastlines), soft cloud shadows, and a blue haze toward the edge of the globe.
- **Clouds.** NASA Blue Marble clouds on a slightly larger sphere, drifting from the clock. They fade on the night side so city lights show through, and fade out as you zoom in, because the cloud map is only 2048 px wide. The sun glint on the ocean also dims up close so it doesn't fill the screen.
- **Atmosphere and stars.** A thin glow around the globe, peaking exactly at its edge, coloured blue on the day side and amber where the sun has just set. About 2,600 faint, fixed stars.
- **Sharp zoom.** Once you zoom past the 8K map's resolution, `src/detail.js` streams NASA GIBS tiles of the area you're looking at. They're about 490 m per pixel at the deepest level, about 10× sharper than the base map. Day uses Blue Marble shaded relief + bathymetry; night uses Black Marble 2016.
  - **Seasons when zoomed in:** the tiles are an August mosaic (measured), so the shader adds a precomputed (this month − August) difference map (`assets/season_MM_4k.png`). Where snow or sea ice makes the difference large, it shows this month's own map instead, so snow stays crisp.
  - **Caching:** tiles are kept in a persistent Cache API store, capped at 1,500 tiles.
  - **Offline:** tile loading stops for 60 s after repeated failures, and the base map stays.
- **Rendering on demand.** It draws at the display rate (60 fps in WebKit) while you interact or during transitions, and at `idleFps` otherwise. With Reduce Motion on, it draws once a minute. It stops completely when WebKit reports the page hidden.
- **macOS behaviour.**
  - It follows Light/Dark mode (in Light mode the sky lifts to a deep slate and the stars dim).
  - It respects Reduce Motion (no drift, pulse or fly animations).
  - The page fades in from black once the textures are on the GPU.
  - It shows no scrollbars, selection, focus rings or context menu.
  - Errors go only to the console. Missing weather hides that part of the label, and a missing cloud or water layer is skipped.

## Performance

These are measured on this MacBook Pro (M4, 10-core GPU, 32 GB) at 3024×1964 with pixel ratio 2, using 8K textures:

| | Result |
|---|---|
| Frame rate while interacting (WKWebView test harness) | **60 fps**, steady: 95% of frames take 19 ms or less. WebKit caps animation at 60 Hz by default. (An earlier "120 fps" figure was wrong: it was measured while a since-fixed bug ran two render loops at once.) |
| Frame rate while streaming detail tiles | 60 fps median. About 2% of frames take 20–28 ms, none over 50 ms. |
| Extra memory while zoomed in | About 300 MB when both day and night tiles are loaded (812 MB vs 509 MB). All of it is released 45 s after zooming out (measured: back to 510 MB). |
| Idle frame rate | 10 fps (the default `idleFps`) |
| Idle CPU inside Plash (`top`, 60 s average, desktop visible) | Page 1.5%, WebKit GPU process 1.0%, Plash 1.3% of one core: **3.7% total**. `top`'s energy-impact figure totals about 8, of which Plash's own window is about 4.7. |
| Memory (`footprint`, which includes GPU memory) | Page about 520 MB, down from 947 MB. Two changes did it: decoded images are freed once they're on the GPU, and anti-aliasing is off. Plash's WebKit GPU process uses about 80 MB. |
| GPU texture memory (estimated) | About 355 MB with 8K textures, about 90 MB in performance mode |

I'd **leave performance mode off** on this Mac: the measured idle cost is small. Turn it on, or lower `idleFps`, if you want the minimum battery cost.

## Assets

`scripts/fetch-assets.sh` downloads these files and verifies their hashes. Credit: NASA Earth Observatory and NASA Goddard Space Flight Center.

| Layer | Source | Size |
|---|---|---|
| Day (one file per month) | Blue Marble NG 2004, topography + bathymetry, e.g. [December](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/december/world.topo.bathy.200412.3x21600x10800.jpg) | Sources 21600×10800; built at 8192×4096 and 4096×2048 for each month |
| Night | [Black Marble 2016, 3 km](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_3km.jpg) | Source 13500×6750; built at 8192 and 4096 |
| Clouds | [Blue Marble clouds](https://assets.science.nasa.gov/content/dam/science/esd/eo/content-feature/bluemarble/images/cloud_combined_2048.jpg) | **2048×1024 only.** Larger versions are no longer online, so clouds soften when zoomed in. |
| Water mask | [Natural Earth 10m land](https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip) (public domain), rasterised by `scripts/make-water-mask.py` | 4096×2048 |

Weather: [Open-Meteo](https://open-meteo.com). Its free plan is for non-commercial use, up to 10,000 calls a day. This page makes at most about 100 a day.

## Troubleshooting

- **Black screen.** Check `curl -I http://localhost:8763/`.
  - If it fails, look at `~/Library/Logs/living-earth.log`. "Address already in use" means another server (for example `scripts/serve.sh`) holds the port.
  - Restart the server with `launchctl kickstart -k gui/$(id -u)/com.living-earth.server`.
- **Changes don't show.** Re-run `./install.sh` (it serves a copy), then `open -g plash:reload`.
- **The globe doesn't react.** Browsing Mode is off.
- **Weather missing.** You're offline or Open-Meteo is down. It retries every 5 minutes. The last good value stays cached for `refreshMinutes`.
- **Debugging.** Open `http://localhost:8763/?debug=1` in Safari and use the Web Inspector.

## Development

```bash
scripts/serve.sh                                     # foreground server (stop the agent first, or set LIVING_EARTH_PORT)
node test/sun.test.mjs                               # sun model vs astropy reference
swiftc -O test/harness.swift -o test/.harness        # WKWebView harness: screenshots + fps measurement
```

To regenerate the sun reference data: `.venv/bin/pip install astropy && .venv/bin/python -I test/make-sun-reference.py`.

## Verified vs untested

**Verified on this Mac**
- WebKit behaviour: `file://` fails, localhost works (module imports, WebGL textures, cross-origin GIBS texture, localStorage, remote fetch).
- The sun model matches astropy within 0.014°.
- Rendering in WKWebView (screenshots at night, noon, dusk and zoomed in), the label and weather, and the pin hover tooltip, all driven by synthetic events.
- Frame rates: 60 fps while interacting, 10 fps idle (measured 9.8–9.9).
- Detail tiles: Lagos by day and night, and the Alps in December (snow kept), compared against detail off. Also checked: no coastline halo, persistent cache (Cache API works in WKWebView), frame pacing while streaming, and memory released after zooming out.
- Seasonal textures (January vs July screenshots), cloud and glint fade when zoomed in, no dark halo on night-side pins.
- Anti-aliasing on vs off: memory measured, edge compared side by side.
- The launchd server starts and serves from Application Support, and refuses non-allowlisted paths and LAN connections.
- Plash loads the page, it fetches weather, and **localStorage persists on disk in Plash's container**.
- WebKit reports `visibilityState = hidden` when the window is covered or off-screen, and the render loop pauses.
- Asset downloads and SHA-256 hashes.

**Untested: needs you at the screen**
- How it looks as the actual wallpaper, and the fade-in.
- Real trackpad and mouse input in Plash Browsing Mode: drag feel, scroll zoom, pinch, double-click.
- Whether Plash forwards `H` and `R` key presses.
- Whether Plash reports the page hidden when windows cover the desktop.
- Energy with `powermetrics` (needs sudo; not run).
- Whether the label clears your Dock.
- Behaviour after sleep/wake and after a login restart.
