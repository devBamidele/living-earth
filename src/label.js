// Corner info label (city · local time · weather) and the pin tooltip.
import { getWeather } from './data.js';

function timeFmt(timeZone, withDay) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      ...(withDay ? { weekday: 'short' } : {}),
    });
  } catch (e) {
    console.warn('[living-earth] bad timeZone, using system time', timeZone, e);
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', ...(withDay ? { weekday: 'short' } : {}) });
  }
}

export class Label {
  constructor(el, cfg) {
    this.el = el;
    this.cfg = cfg;
    this.fmt = timeFmt(cfg.location.timeZone, true);
    this.weather = null;
    if (!cfg.label.show) {
      el.hidden = true;
      return;
    }
    const [v, h] = cfg.label.corner.split('-');
    el.style[v === 'top' ? 'top' : 'bottom'] = `${cfg.label.insetY}px`;
    el.style[h === 'right' ? 'right' : 'left'] = `${cfg.label.insetX}px`;
    el.style.textAlign = h === 'right' ? 'right' : 'left';
    el.innerHTML = '<div class="city"></div><div class="meta"><span class="time"></span><span class="wx"></span></div>';
    el.querySelector('.city').textContent = cfg.location.name;
    this.timeEl = el.querySelector('.time');
    this.wxEl = el.querySelector('.wx');
    this._tick();
    if (cfg.weather.enabled) this._refreshWeather();
  }

  _tick() {
    this.timeEl.textContent = this.fmt.format(new Date());
    // Re-run exactly at the next minute boundary.
    clearTimeout(this._t);
    this._t = setTimeout(() => this._tick(), 60000 - (Date.now() % 60000) + 50);
  }

  async _refreshWeather() {
    const w = await getWeather(this.cfg.location, this.cfg.weather);
    if (w) this.wxEl.textContent = ` · ${w.temp}${w.unit}${w.text ? ' ' + w.text : ''}`;
    // Keep last good value on failure; try again later.
    clearTimeout(this._w);
    this._w = setTimeout(() => this._refreshWeather(), (w ? this.cfg.weather.refreshMinutes : 5) * 60000);
  }

  /** Called when the page becomes visible again after sleep etc. */
  refresh() {
    if (!this.cfg.label.show) return;
    this._tick();
    if (this.cfg.weather.enabled) this._refreshWeather();
  }
}

export class Tooltip {
  constructor(el) {
    this.el = el;
    this.fmts = new Map();
    this.current = null;
  }

  show(hit) {
    const { pin } = hit;
    let f = this.fmts.get(pin.timeZone);
    if (!f) this.fmts.set(pin.timeZone, (f = timeFmt(pin.timeZone, false)));
    this.el.textContent = `${pin.name} · ${f.format(new Date())}`;
    this.el.style.transform = `translate(${Math.round(hit.x + 14)}px, ${Math.round(hit.y - 12)}px)`;
    this.el.classList.add('on');
    this.current = pin;
  }

  hide() {
    this.el.classList.remove('on');
    this.current = null;
  }
}
