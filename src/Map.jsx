import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useApp } from './lib.jsx';

const TILES = import.meta.env.VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const CREDIT = import.meta.env.VITE_TILE_CREDIT || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const div = (cls, html = '', size = [0, 0]) => L.divIcon({ className: '', html: `<div class="${cls}">${html}</div>`, iconSize: size });
const pill = (name, min) => `${min ? `<b>${esc(min)}<small>min</small></b>` : ''}<span>${esc(name)}</span>`;

/** path: [{name,lat,lng}], bus/user: {lat,lng}, buses: [{lat,lng,label}], stops with onPick make tappable dots. */
export default function Map({ path, endMin, bus, user, stops, onPick, picked, buses, pin, pad = [70, 40, 60, 40], onPoint }) {
  const el = useRef(), map = useRef(), layer = useRef(), busMark = useRef(), { city } = useApp(), cb = useRef({}); cb.current = { onPick, onPoint };
  useEffect(() => {
    const m = (map.current = L.map(el.current, { zoomControl: false, attributionControl: true, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([23.8, 90.4], 12)); m.attributionControl.setPrefix(false);
    const tiles = L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT }).addTo(m); layer.current = L.layerGroup().addTo(m); m.net = L.layerGroup().addTo(m);
    tiles.once('tileload', () => m.net.remove()); m.on('click', (e) => cb.current.onPoint?.(e.latlng));
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current); return () => { ro.disconnect(); m.stop(); m.remove(); busMark.current = null; };
  }, []);
  // Until street tiles arrive (or when they cannot), draw our own route network.
  useEffect(() => {
    const m = map.current; if (!city || !m) return; m.net.clearLayers(); const by = Object.fromEntries(city.stops.map((s) => [s.id, s]));
    for (const l of city.lines) L.polyline(l.stops.map((i) => by[i]).filter(Boolean), { color: '#fff', weight: 9, interactive: false, pane: 'tilePane' }).addTo(m.net);
  }, [city]);
  const key = JSON.stringify([path, user, picked?.id, pin]);
  useEffect(() => {
    const m = map.current, g = layer.current; g.clearLayers(); const pts = [];
    if (path?.length) {
      pts.push(...path); L.polyline(path, { color: '#2d55de', weight: 5, interactive: false, keyboard: false }).addTo(g);
      path.slice(1, -1).forEach((s) => L.circleMarker(s, { radius: 4, color: '#2d55de', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(esc(s.name)).addTo(g));
      const a = path[0], b = path.at(-1);
      L.marker(a, { icon: div('dot'), interactive: false, keyboard: false }).addTo(g); if (a.name) L.marker(a, { icon: div('pill', pill(a.name)), interactive: false, keyboard: false }).addTo(g);
      L.marker(b, { icon: div('pinmark'), interactive: false, keyboard: false }).addTo(g); L.marker(b, { icon: div('pill end', pill(b.name, endMin)), interactive: false, keyboard: false }).addTo(g);
    }
    if (user) { L.marker(user, { icon: div('youdot'), interactive: false, keyboard: false }).addTo(g); if (!path?.length) pts.push(user); }
    if (pin) { L.marker(pin, { icon: div('pinmark'), interactive: false, keyboard: false }).addTo(g); pts.push(pin); }
    if (picked) { L.marker(picked, { icon: div('dot'), interactive: false, keyboard: false }).addTo(g); L.marker(picked, { icon: div('pill', pill(picked.name)), interactive: false, keyboard: false }).addTo(g); pts.push(picked); }
    if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [pad[3], pad[0]], paddingBottomRight: [pad[1], pad[2]], maxZoom: 16, animate: false }); else if (pts.length) m.setView(pts[0], 14, { animate: false });
  }, [key, endMin]);
  useEffect(() => {
    if (!stops) return; const g = L.layerGroup().addTo(map.current);
    stops.forEach((s) => L.circleMarker(s, { radius: 7, color: '#2d55de', weight: 2, fillColor: '#fff', fillOpacity: 1, bubblingMouseEvents: false }).bindTooltip(esc(s.name)).on('click', () => cb.current.onPick?.(s)).addTo(g)); return () => g.remove();
  }, [stops]);
  useEffect(() => {
    if (!bus) { busMark.current?.remove(); busMark.current = null; return; }
    if (busMark.current) busMark.current.setLatLng(bus); else busMark.current = L.marker(bus, { icon: div('busmark', '<img src="/img/bus-white.png" alt="">'), zIndexOffset: 900, interactive: false, keyboard: false }).addTo(map.current);
  }, [bus?.lat, bus?.lng]);
  const fitted = useRef(false);
  useEffect(() => {
    if (!buses) return; if (buses.length && !fitted.current) { fitted.current = true; map.current.fitBounds(L.latLngBounds(buses), { padding: [60, 60], maxZoom: 13, animate: false }); } const g = L.layerGroup().addTo(map.current); buses.forEach((b) => L.marker(b, { icon: div('busmark', '<img src="/img/bus-white.png" alt="">') }).bindTooltip(esc(b.label), { permanent: true, direction: 'top', offset: [0, -18] }).addTo(g)); return () => g.remove();
  }, [JSON.stringify(buses)]);
  return <div className="map" ref={el} role="region" aria-label="Map" />;
}
