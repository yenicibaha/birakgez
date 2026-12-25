// Builds public/map-dark.json: OpenFreeMap's "dark" style with readable labels, blue-black water and clearer roads.
// Usage: node tools/map-style.mjs
import { writeFileSync } from 'node:fs';

const s = await (await fetch('https://tiles.openfreemap.org/styles/dark')).json();
const LAND = '#121416', WATER = '#1c2a38', set = {
  background: { 'background-color': LAND }, water: { 'fill-color': WATER }, waterway: { 'line-color': WATER },
  landuse_residential: { 'fill-color': '#16191b' }, landcover_wood: { 'fill-color': '#17221c' }, landuse_park: { 'fill-color': '#18261f' },
  building: { 'fill-color': '#1b1e21', 'fill-outline-color': '#24282c' },
  highway_path: { 'line-color': '#23272b' }, highway_minor: { 'line-color': '#262b2f' },
  highway_major_casing: { 'line-color': '#0c0e0f' }, highway_major_inner: { 'line-color': '#3a4147' }, highway_major_subtle: { 'line-color': '#30363b' },
  highway_motorway_casing: { 'line-color': '#0c0e0f' }, highway_motorway_inner: { 'line-color': '#59626a' }, highway_motorway_subtle: { 'line-color': '#3a4147' },
  road_pier: { 'line-color': '#1b1e21' }, road_area_pier: { 'fill-color': '#1b1e21' },
};
const halo = { 'text-halo-color': LAND, 'text-halo-width': 1.4, 'text-halo-blur': 0 };
for (const l of s.layers) {
  Object.assign(l.paint ??= {}, set[l.id]);
  delete l.paint['fill-pattern'];
  if (l.type !== 'symbol' || !l.layout?.['text-field']) continue;
  if (l.id === 'water_name') Object.assign(l.paint, { 'text-color': '#6f8ba6', 'text-halo-color': WATER, 'text-halo-width': 1 });
  else Object.assign(l.paint, halo, { 'text-color': l.id.startsWith('highway') ? '#7f8a92' : /city|town|state|country/.test(l.id) ? '#e3e8ea' : '#a3adb3' });
}
s.name = 'BırakGez dark';
writeFileSync(new URL('../public/map-dark.json', import.meta.url), JSON.stringify(s));
