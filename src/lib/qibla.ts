// Accurate Qibla bearing & great-circle distance calculator using spherical trigonometry.
// Kaaba coordinates (Masjid al-Haram, Mecca, Saudi Arabia)

export const KAABA_COORDS = {
  latitude: 21.422487,
  longitude: 39.826206,
} as const;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371.0088;

export function normalizeDegrees(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Calculates the initial great-circle bearing (clockwise from True North, 0..360°)
 * from the given WGS84 latitude/longitude to the Kaaba.
 */
export function calculateQiblaBearing(latitude: number, longitude: number): number {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return 0;
  const lat1 = Math.max(-89.9999, Math.min(89.9999, latitude)) * DEG_TO_RAD;
  const lon1 = longitude * DEG_TO_RAD;
  const lat2 = KAABA_COORDS.latitude * DEG_TO_RAD;
  const lon2 = KAABA_COORDS.longitude * DEG_TO_RAD;

  const dLon = lon2 - lon1;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeDegrees(Math.atan2(y, x) * RAD_TO_DEG);
}

/**
 * Calculates the great-circle distance in kilometers from the given coordinates to the Kaaba.
 */
export function calculateDistanceToKaabaKm(latitude: number, longitude: number): number {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return 0;
  const lat1 = latitude * DEG_TO_RAD;
  const lat2 = KAABA_COORDS.latitude * DEG_TO_RAD;
  const dLat = (KAABA_COORDS.latitude - latitude) * DEG_TO_RAD;
  const dLon = (KAABA_COORDS.longitude - longitude) * DEG_TO_RAD;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c);
}

export function getCardinalDirection(bearing: number, locale: 'ar' | 'en'): string {
  const dirsEn = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const dirsAr = ['شمال', 'شمال شرق', 'شرق', 'جنوب شرق', 'جنوب', 'جنوب غرب', 'غرب', 'شمال غرب'];
  const idx = Math.round(normalizeDegrees(bearing) / 45) % 8;
  return locale === 'ar' ? dirsAr[idx] : dirsEn[idx];
}

/**
 * Shortest signed angular difference from heading to Qibla (-180..+180).
 * Positive means turn right (clockwise), negative means turn left (counter-clockwise).
 */
export function getRelativeQiblaOffset(qiblaBearing: number, deviceHeading: number): number {
  const diff = normalizeDegrees(qiblaBearing - deviceHeading);
  return diff > 180 ? diff - 360 : diff;
}
