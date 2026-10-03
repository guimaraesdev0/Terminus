import fs from 'node:fs';
import { AndroidError, emulatorCommand } from './android-service';

// GPS simulation for Android emulators, the same mechanism as Android Studio's
// Extended Controls > Location: `adb emu geo fix <lng> <lat> [alt]`.
// Routes are played by interpolating a polyline at a constant speed and sending
// one fix per tick. Physical devices need a mock-location app instead.

export interface LatLng {
  lat: number;
  lng: number;
  alt?: number;
}

export interface RouteStatus {
  serial: string;
  state: 'playing' | 'paused' | 'finished' | 'stopped' | 'error';
  speedKmh: number;
  loop: boolean;
  totalMeters: number;
  traveledMeters: number;
  progress: number;
  position: LatLng | null;
  bearing: number | null;
  points: number;
  source: 'straight' | 'roads' | 'gpx' | 'kml';
  startedAt: string;
  etaSeconds: number | null;
  error: string | null;
}

interface RoutePlayer {
  status: RouteStatus;
  path: LatLng[];
  cumulative: number[];
  timer: NodeJS.Timeout | null;
  lastTick: number;
}

const TICK_MS = 1000;
const players = new Map<string, RoutePlayer>();
const lastFix = new Map<string, LatLng & { at: string }>();

const EARTH_RADIUS_M = 6371000;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearingDegrees(a: LatLng, b: LatLng): number {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function parseLatLng(value: string, label = 'coordinate'): LatLng {
  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length < 2 || parts.some((part) => !Number.isFinite(part))) {
    throw new AndroidError(`Invalid ${label} "${value}". Use "lat,lng" (e.g. -23.5614,-46.6559).`);
  }
  const [lat, lng, alt] = parts;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new AndroidError(`Out-of-range ${label}: ${value}`);
  return { lat, lng, ...(alt !== undefined ? { alt } : {}) };
}

export async function setLocation(serial: string, point: LatLng): Promise<void> {
  if (!/^emulator-\d+$/.test(serial)) {
    throw new AndroidError('GPS simulation only works on emulators (adb emu geo fix). Physical devices need a mock-location app.');
  }
  // geo fix takes longitude first.
  const args = ['geo', 'fix', point.lng.toFixed(7), point.lat.toFixed(7)];
  if (point.alt !== undefined) args.push(point.alt.toFixed(1));
  const output = await emulatorCommand(serial, args);
  if (/KO/i.test(output)) throw new AndroidError(`Emulator rejected the location: ${output.trim()}`);
  lastFix.set(serial, { ...point, at: new Date().toISOString() });
}

export function getLastFix(serial: string) {
  return lastFix.get(serial) ?? null;
}

// Road-following geometry from the public OSRM demo server (opt-in: the
// coordinates are sent to router.project-osrm.org).
export async function fetchRoadRoute(points: LatLng[], profile: 'driving' | 'walking' | 'cycling' = 'driving'): Promise<LatLng[]> {
  const coordinates = points.map((point) => `${point.lng},${point.lat}`).join(';');
  const osrmProfile = profile === 'walking' ? 'foot' : profile === 'cycling' ? 'bike' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${osrmProfile}/${coordinates}?overview=full&geometries=geojson`;
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const data = await response.json().catch(() => null) as { code?: string; message?: string; routes?: Array<{ geometry?: { coordinates?: number[][] } }> } | null;
  const line = data?.routes?.[0]?.geometry?.coordinates;
  if (!response.ok || data?.code !== 'Ok' || !Array.isArray(line) || line.length < 2) {
    throw new AndroidError(`Road routing failed: ${data?.message || data?.code || `HTTP ${response.status}`}`);
  }
  return line.map(([lng, lat]) => ({ lat, lng }));
}

// Reads <trkpt>/<rtept>/<wpt> (GPX) or <coordinates> (KML) in document order.
export function readRouteFile(filePath: string): { points: LatLng[]; source: 'gpx' | 'kml' } {
  if (!fs.existsSync(filePath)) throw new AndroidError(`Route file not found: ${filePath}`);
  const xml = fs.readFileSync(filePath, 'utf-8');
  if (/\.kml$/i.test(filePath) || /<kml[\s>]/i.test(xml)) {
    const points: LatLng[] = [];
    for (const block of xml.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/gi)) {
      for (const tuple of block[1].trim().split(/\s+/)) {
        const [lng, lat, alt] = tuple.split(',').map(Number);
        if (Number.isFinite(lat) && Number.isFinite(lng)) points.push({ lat, lng, ...(Number.isFinite(alt) ? { alt } : {}) });
      }
    }
    if (points.length < 2) throw new AndroidError('KML file has fewer than 2 coordinates.');
    return { points, source: 'kml' };
  }

  const points: LatLng[] = [];
  // A point is either self-closing (<trkpt .../>) or has a body (<trkpt ...>...</trkpt>).
  for (const match of xml.matchAll(/<(trkpt|rtept|wpt)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gi)) {
    const attributes = match[2] ?? '';
    const lat = Number(/lat="([^"]+)"/.exec(attributes)?.[1]);
    const lng = Number(/lon="([^"]+)"/.exec(attributes)?.[1]);
    const ele = Number(/<ele>([^<]+)<\/ele>/.exec(match[3] ?? '')?.[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) points.push({ lat, lng, ...(Number.isFinite(ele) ? { alt: ele } : {}) });
  }
  if (points.length < 2) throw new AndroidError('GPX file has fewer than 2 track/route points.');
  return { points, source: 'gpx' };
}

function positionAt(player: RoutePlayer, meters: number): { point: LatLng; bearing: number } {
  const { path, cumulative } = player;
  if (meters <= 0) return { point: path[0], bearing: bearingDegrees(path[0], path[1]) };
  const total = cumulative[cumulative.length - 1];
  if (meters >= total) {
    const last = path.length - 1;
    return { point: path[last], bearing: bearingDegrees(path[last - 1], path[last]) };
  }
  let segment = 1;
  while (cumulative[segment] < meters) segment += 1;
  const a = path[segment - 1];
  const b = path[segment];
  const span = cumulative[segment] - cumulative[segment - 1];
  const t = span > 0 ? (meters - cumulative[segment - 1]) / span : 0;
  const point: LatLng = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
  if (a.alt !== undefined && b.alt !== undefined) point.alt = a.alt + (b.alt - a.alt) * t;
  return { point, bearing: bearingDegrees(a, b) };
}

function snapshot(player: RoutePlayer): RouteStatus {
  const { status } = player;
  const remaining = status.totalMeters - status.traveledMeters;
  return {
    ...status,
    progress: status.totalMeters > 0 ? Math.min(1, status.traveledMeters / status.totalMeters) : 1,
    etaSeconds: status.state === 'playing' && status.speedKmh > 0 ? Math.round(remaining / (status.speedKmh / 3.6)) : null
  };
}

function scheduleTick(serial: string, player: RoutePlayer) {
  player.timer = setTimeout(() => void tick(serial, player), TICK_MS);
}

async function tick(serial: string, player: RoutePlayer) {
  if (players.get(serial) !== player || player.status.state !== 'playing') return;
  const now = Date.now();
  const elapsedSeconds = (now - player.lastTick) / 1000;
  player.lastTick = now;
  const { status } = player;

  status.traveledMeters += (status.speedKmh / 3.6) * elapsedSeconds;
  if (status.traveledMeters >= status.totalMeters) {
    status.traveledMeters = status.loop ? status.traveledMeters % status.totalMeters : status.totalMeters;
  }

  const { point, bearing } = positionAt(player, status.traveledMeters);
  try {
    await setLocation(serial, point);
    status.position = point;
    status.bearing = Math.round(bearing);
  } catch (error) {
    status.state = 'error';
    status.error = error instanceof Error ? error.message : String(error);
    player.timer = null;
    return;
  }

  if (!status.loop && status.traveledMeters >= status.totalMeters) {
    status.state = 'finished';
    player.timer = null;
    return;
  }
  scheduleTick(serial, player);
}

export async function startRoute(
  serial: string,
  path: LatLng[],
  options: { speedKmh: number; loop?: boolean; source: RouteStatus['source'] }
): Promise<RouteStatus> {
  if (path.length < 2) throw new AndroidError('A route needs at least 2 points.');
  if (!(options.speedKmh > 0 && options.speedKmh <= 1200)) throw new AndroidError('Speed must be between 0 and 1200 km/h.');
  stopRoute(serial);

  const cumulative = [0];
  for (let index = 1; index < path.length; index += 1) {
    cumulative.push(cumulative[index - 1] + distanceMeters(path[index - 1], path[index]));
  }
  const totalMeters = cumulative[cumulative.length - 1];
  if (totalMeters < 1) throw new AndroidError('Route start and end are the same point.');

  const player: RoutePlayer = {
    path,
    cumulative,
    timer: null,
    lastTick: Date.now(),
    status: {
      serial,
      state: 'playing',
      speedKmh: options.speedKmh,
      loop: Boolean(options.loop),
      totalMeters: Math.round(totalMeters),
      traveledMeters: 0,
      progress: 0,
      position: path[0],
      bearing: Math.round(bearingDegrees(path[0], path[1])),
      points: path.length,
      source: options.source,
      startedAt: new Date().toISOString(),
      etaSeconds: null,
      error: null
    }
  };
  players.set(serial, player);
  await setLocation(serial, path[0]);
  player.lastTick = Date.now();
  scheduleTick(serial, player);
  return snapshot(player);
}

export function routeStatus(serial: string): RouteStatus | null {
  const player = players.get(serial);
  return player ? snapshot(player) : null;
}

export function pauseRoute(serial: string): RouteStatus {
  const player = players.get(serial);
  if (!player) throw new AndroidError('No route is playing on this device.');
  if (player.timer) clearTimeout(player.timer);
  player.timer = null;
  if (player.status.state === 'playing') player.status.state = 'paused';
  return snapshot(player);
}

export function resumeRoute(serial: string): RouteStatus {
  const player = players.get(serial);
  if (!player) throw new AndroidError('No route is loaded on this device.');
  if (player.status.state !== 'paused') return snapshot(player);
  player.status.state = 'playing';
  player.lastTick = Date.now();
  scheduleTick(serial, player);
  return snapshot(player);
}

export function setRouteSpeed(serial: string, speedKmh: number): RouteStatus {
  const player = players.get(serial);
  if (!player) throw new AndroidError('No route is loaded on this device.');
  if (!(speedKmh > 0 && speedKmh <= 1200)) throw new AndroidError('Speed must be between 0 and 1200 km/h.');
  player.status.speedKmh = speedKmh;
  return snapshot(player);
}

export function stopRoute(serial: string): RouteStatus | null {
  const player = players.get(serial);
  if (!player) return null;
  if (player.timer) clearTimeout(player.timer);
  player.timer = null;
  if (player.status.state === 'playing' || player.status.state === 'paused') player.status.state = 'stopped';
  players.delete(serial);
  return snapshot(player);
}

export function stopAllRoutes() {
  for (const serial of [...players.keys()]) stopRoute(serial);
}
