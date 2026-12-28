/** Formatage des valeurs du HUD (fonctions pures, testées). */

export function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.floor(safe * 10 + 1e-6);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatSpeed(kmh: number): string {
  if (!Number.isFinite(kmh) || kmh < 0) return '0';
  return String(Math.round(kmh));
}

export function formatAltitude(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  return `${Math.round(meters)} M`;
}

export function formatDistanceShort(meters: number): string {
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}
