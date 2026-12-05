// Living Earth configuration.
// Copy to config.js (gitignored) and edit there; config.js overrides these values.
// Anything you leave out falls back to the defaults below.
window.LIVING_EARTH_CONFIG = {
  // Home view + info label location.
  location: { name: 'Lagos', lat: 6.5244, lon: 3.3792, timeZone: 'Africa/Lagos' },

  // Pins on the globe. timeZone (IANA name) is used for the local time tooltip.
  pins: [
    { name: 'Lagos', lat: 6.5244, lon: 3.3792, timeZone: 'Africa/Lagos' },
    { name: 'Abuja', lat: 9.0765, lon: 7.3986, timeZone: 'Africa/Lagos' },
  ],

  ambient: {
    // 'drift'  = gentle sway around home (home stays in view)
    // 'rotate' = slow continuous rotation (Earth spins under the camera)
    // 'none'   = still
    motion: 'drift',
    rotationSpeed: 1.5,   // degrees per minute, for 'rotate'
    driftAmplitude: 8,    // degrees either side of home, for 'drift'
    driftPeriod: 15,      // minutes per full sway, for 'drift'
  },

  // Seconds without input before easing back to the home view.
  idleTimeout: 30,

  // Globe size at home: fraction of screen height the globe fills (0.4 – 0.95).
  homeSize: 0.78,

  label: {
    show: true,
    corner: 'bottom-left',        // 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'
    insetX: 36,                   // px from the side
    insetY: 104,                  // px from top/bottom (default clears a bottom Dock)
  },

  weather: {
    enabled: true,                // Open-Meteo (free, no key, non-commercial use)
    units: 'celsius',             // 'celsius' | 'fahrenheit'
    refreshMinutes: 15,
  },

  clouds: { enabled: true, driftDegreesPerHour: 0.6 },

  // Sharp imagery when zoomed in: streams NASA GIBS tiles (~490 m/pixel) for the
  // area you're looking at. Needs network; cached on disk; no cost until you zoom in.
  detail: { enabled: true },

  // Lower texture resolution (4K instead of 8K), no cloud-shadow pass, 5 fps idle, 1.5x pixel ratio.
  performanceMode: false,

  idleFps: 10,                    // frames per second while nothing is moving fast
  maxPixelRatio: 2,
  antialias: false,               // true = smoother globe edge, ~170 MB more memory at Retina resolution
};
