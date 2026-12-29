import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Compass, LocateFixed, Info, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  calculateDistanceToKaabaKm,
  calculateQiblaBearing,
  getCardinalDirection,
  getRelativeQiblaOffset,
  normalizeDegrees,
} from '../lib/qibla';
import { formatNum, type Locale, type NumeralSystem } from '../lib/i18n';
import { localizeCityName } from '../lib/prayerTimes';
import { TiltCard3D } from './Spatial3D';

interface QiblaCompassProps {
  locale: Locale;
  numerals: NumeralSystem;
  latitude: number;
  longitude: number;
  city: string;
  onUpdateCoords?: (latitude: number, longitude: number) => void;
}

type SensorState = 'idle' | 'listening' | 'unavailable' | 'denied';

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

export const QiblaCompass: React.FC<QiblaCompassProps> = ({
  locale,
  numerals,
  latitude,
  longitude,
  city,
  onUpdateCoords,
}) => {
  const { t } = useTranslation();
  const isAr = locale === 'ar';
  const num = (v: number | string) => formatNum(v, numerals);

  const [coords, setCoords] = useState<{ lat: number; lng: number; source: 'profile' | 'gps' }>({
    lat: latitude,
    lng: longitude,
    source: 'profile',
  });
  const [locBusy, setLocBusy] = useState(false);
  const [locMessage, setLocMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [sensorState, setSensorState] = useState<SensorState>('idle');
  const [heading, setHeading] = useState<number | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [isAbsolute, setIsAbsolute] = useState(false);

  useEffect(() => {
    setCoords((prev) => (prev.source === 'gps' ? prev : { lat: latitude, lng: longitude, source: 'profile' }));
  }, [latitude, longitude]);

  const bearing = calculateQiblaBearing(coords.lat, coords.lng);
  const distanceKm = calculateDistanceToKaabaKm(coords.lat, coords.lng);
  const cardinal = getCardinalDirection(bearing, locale);
  const roundedBearing = Math.round(bearing * 10) / 10;

  const handleRequestGps = () => {
    setLocMessage(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocMessage({ kind: 'err', text: t('qibla.geoUnsupported') });
      return;
    }
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setCoords({ lat, lng, source: 'gps' });
        onUpdateCoords?.(lat, lng);
        setLocMessage({ kind: 'ok', text: t('qibla.geoUpdated') });
        setLocBusy(false);
      },
      (err) => {
        setLocMessage({
          kind: 'err',
          text: err.code === 1 ? t('qibla.geoDenied') : t('qibla.geoFailed'),
        });
        setLocBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const attachSensorListener = useCallback(() => {
    let receivedData = false;
    const handler = (ev: Event) => {
      const e = ev as DeviceOrientationEventiOS;
      let nextHeading: number | null = null;
      let abs = false;

      if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) {
        nextHeading = normalizeDegrees(e.webkitCompassHeading);
        abs = true;
        if (typeof e.webkitCompassAccuracy === 'number' && e.webkitCompassAccuracy >= 0) {
          setAccuracy(Math.round(e.webkitCompassAccuracy));
        }
      } else if (typeof e.alpha === 'number' && Number.isFinite(e.alpha)) {
        nextHeading = normalizeDegrees(360 - e.alpha);
        abs = Boolean(e.absolute || ev.type === 'deviceorientationabsolute');
      }

      if (nextHeading !== null) {
        receivedData = true;
        setHeading(nextHeading);
        setIsAbsolute(abs);
        setSensorState('listening');
      }
    };

    const eventName = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(eventName, handler, true);

    // Honestly detect desktops/browsers with no real compass hardware within 1.8s
    const timeoutId = window.setTimeout(() => {
      if (!receivedData) {
        setSensorState('unavailable');
      }
    }, 1800);

    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener(eventName, handler, true);
    };
  }, []);

  const cleanupRef = React.useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const handleEnableCompass = async () => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setSensorState('unavailable');
      return;
    }

    cleanupRef.current?.();
    const ctor = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };

    if (typeof ctor.requestPermission === 'function') {
      try {
        const perm = await ctor.requestPermission();
        if (perm !== 'granted') {
          setSensorState('denied');
          return;
        }
      } catch {
        setSensorState('denied');
        return;
      }
    }

    setSensorState('listening');
    cleanupRef.current = attachSensorListener();
  };

  const hasLiveHeading = sensorState === 'listening' && heading !== null;
  const relativeOffset = hasLiveHeading ? getRelativeQiblaOffset(bearing, heading) : null;
  const isAligned = relativeOffset !== null && Math.abs(relativeOffset) <= 8;
  // Track cumulative unwrapped angle so crossing 359° ↔ 1° rotates by the shortest delta (2°) instead of spinning 358°
  const unwrappedDialRef = React.useRef<number>(0);
  if (hasLiveHeading) {
    const target = -heading;
    const prev = unwrappedDialRef.current;
    const delta = ((((target - prev) % 360) + 540) % 360) - 180;
    unwrappedDialRef.current = prev + delta;
  } else {
    unwrappedDialRef.current = 0;
  }
  const dialRotation = hasLiveHeading ? unwrappedDialRef.current : 0;
  // Needle points to Qibla relative to the dial (so when dial is North-up it shows true bearing from North)
  const qiblaNeedleRotation = bearing;

  const accuracyWarning = accuracy !== null && accuracy > 25;

  return (
    <TiltCard3D maxTilt={1.2} className="glass-panel rounded-[26px] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-slate-900 dark:text-white">
            <Compass className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
            {t('qibla.title')}
          </h2>
          <p className="mt-1 max-w-xl text-xs text-slate-600 dark:text-slate-300">
            {t('qibla.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={locBusy}
            onClick={handleRequestGps}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            {locBusy ? t('qibla.locating') : t('qibla.useMyLocation')}
          </button>
          <button
            type="button"
            onClick={handleEnableCompass}
            className="flex items-center gap-1.5 rounded-xl bg-black/[0.06] px-3.5 py-2 text-xs font-medium hover:bg-black/10 dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {hasLiveHeading ? t('qibla.recalibrate') : t('qibla.enableCompass')}
          </button>
        </div>
      </div>

      {locMessage && (
        <div
          className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs ${
            locMessage.kind === 'ok'
              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-500/15 text-rose-800 dark:text-rose-200'
          }`}
        >
          {locMessage.kind === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{locMessage.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
        {/* Interactive Compass Dial */}
        <div className="flex flex-col items-center justify-center lg:col-span-6">
          <div className="relative flex h-64 w-64 items-center justify-center sm:h-72 sm:w-72">
            {/* Fixed top reference pointer (device forward direction) */}
            <div className="absolute -top-2 left-1/2 z-20 -translate-x-1/2">
              <div
                className={`h-0 w-0 border-x-[8px] border-b-[14px] border-x-transparent transition-colors ${
                  isAligned ? 'border-b-emerald-500' : 'border-b-[#b48a3e] dark:border-b-[#d4af63]'
                }`}
              />
            </div>

            {/* Rotating compass card */}
            <div
              className={`relative h-full w-full rounded-full border-2 shadow-inner transition-transform duration-200 ease-out ${
                isAligned
                  ? 'border-emerald-500 bg-emerald-500/[0.08] shadow-emerald-500/20'
                  : 'border-[#b48a3e]/40 bg-gradient-to-br from-white/70 to-black/[0.04] dark:from-white/[0.06] dark:to-black/40'
              }`}
              style={{ transform: `rotate(${dialRotation}deg)` }}
            >
              {/* Tick marks */}
              {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
                <div
                  key={deg}
                  className="absolute inset-0 flex justify-center"
                  style={{ transform: `rotate(${deg}deg)` }}
                >
                  <span
                    className={`mt-1.5 block rounded-full ${
                      deg % 90 === 0 ? 'h-3 w-0.5 bg-[#9a732f] dark:bg-[#d4af63]' : 'h-2 w-px bg-slate-400/60'
                    }`}
                  />
                </div>
              ))}

              {/* Cardinal Labels */}
              <span className="absolute top-5 left-1/2 -translate-x-1/2 font-display text-xs font-bold text-emerald-700 dark:text-emerald-400">
                {isAr ? 'ش' : 'N'}
              </span>
              <span className="absolute bottom-5 left-1/2 -translate-x-1/2 font-display text-xs font-semibold text-slate-500">
                {isAr ? 'ج' : 'S'}
              </span>
              <span className="absolute top-1/2 right-5 -translate-y-1/2 font-display text-xs font-semibold text-slate-500">
                {isAr ? 'ق' : 'E'}
              </span>
              <span className="absolute top-1/2 left-5 -translate-y-1/2 font-display text-xs font-semibold text-slate-500">
                {isAr ? 'غ' : 'W'}
              </span>

              {/* Qibla Bearing Needle */}
              <div
                className="absolute inset-0 flex flex-col items-center pt-9"
                style={{ transform: `rotate(${qiblaNeedleRotation}deg)` }}
              >
                <div className="flex flex-col items-center">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-lg text-[10px] font-bold text-white shadow-md ${
                      isAligned ? 'bg-emerald-600' : 'bg-[#1a1a1a] ring-2 ring-[#d4af63]'
                    }`}
                    title={t('qibla.kaabaLabel')}
                  >
                    {isAr ? '🕋' : '🕋'}
                  </div>
                  <div
                    className={`mt-0.5 h-16 w-1 rounded-full ${
                      isAligned ? 'bg-emerald-500' : 'bg-gradient-to-b from-[#d4af63] to-emerald-600/30'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* Center readout */}
            <div className="glass-elevated pointer-events-none absolute inset-auto z-10 flex h-24 w-24 flex-col items-center justify-center rounded-full text-center">
              <span className="font-mono-nums text-xl font-bold text-slate-900 dark:text-white" dir="ltr">
                {num(roundedBearing)}°
              </span>
              <span className="text-[11px] font-medium text-[#9a732f] dark:text-[#d4af63]">{cardinal}</span>
            </div>
          </div>

          <div className="mt-3 text-center text-xs font-medium">
            {isAligned ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t('qibla.aligned')}
              </span>
            ) : hasLiveHeading && relativeOffset !== null ? (
              <span className="text-slate-700 dark:text-slate-200">
                {relativeOffset > 0
                  ? t('qibla.turnRight', { deg: num(Math.round(Math.abs(relativeOffset))) })
                  : t('qibla.turnLeft', { deg: num(Math.round(Math.abs(relativeOffset))) })}
              </span>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                {t('qibla.staticNorthUp', { deg: num(roundedBearing), dir: cardinal })}
              </span>
            )}
          </div>
        </div>

        {/* Metrics & Honest Sensor Status */}
        <div className="space-y-3 lg:col-span-6">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-black/[0.035] p-4 dark:bg-white/[0.05]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{t('qibla.bearingLabel')}</div>
              <div className="mt-1 font-mono-nums text-2xl font-semibold text-emerald-700 dark:text-emerald-400" dir="ltr">
                {num(roundedBearing)}°
              </div>
              <div className="text-[11px] text-[#9a732f] dark:text-[#d4af63]">{cardinal}</div>
            </div>
            <div className="rounded-2xl bg-black/[0.035] p-4 dark:bg-white/[0.05]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{t('qibla.distanceLabel')}</div>
              <div className="mt-1 font-mono-nums text-2xl font-semibold text-slate-900 dark:text-white" dir="ltr">
                {num(distanceKm.toLocaleString('en-US'))}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{t('qibla.kmUnit')}</div>
            </div>
          </div>

          <div className="rounded-2xl bg-black/[0.035] p-4 text-xs space-y-1 dark:bg-white/[0.05]">
            <div className="font-semibold text-slate-900 dark:text-white">{t('qibla.activeCoords')}</div>
            <div className="text-slate-600 dark:text-slate-300">
              {coords.source === 'gps' ? t('qibla.gpsSource') : `${localizeCityName(city, locale)} (${t('qibla.savedSource')})`}
            </div>
            <div className="font-mono-nums text-[11px] text-slate-500 dark:text-slate-400" dir="ltr">
              {coords.lat.toFixed(4)}°, {coords.lng.toFixed(4)}°
            </div>
          </div>

          {/* Honest Compass Sensor Mode Disclosure */}
          <div
            className={`rounded-2xl border p-3.5 text-xs space-y-1.5 ${
              hasLiveHeading && isAbsolute && !accuracyWarning
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {hasLiveHeading && isAbsolute && !accuracyWarning ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <Info className="h-4 w-4 shrink-0" />
              )}
              <span>
                {sensorState === 'listening' && hasLiveHeading
                  ? accuracyWarning
                    ? t('qibla.lowAccuracyTitle')
                    : isAbsolute
                    ? t('qibla.liveSensorTitle')
                    : t('qibla.relativeSensorTitle')
                  : sensorState === 'denied'
                  ? t('qibla.sensorDeniedTitle')
                  : sensorState === 'unavailable'
                  ? t('qibla.fallbackTitle')
                  : t('qibla.sensorIdleTitle')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed opacity-90">
              {sensorState === 'listening' && hasLiveHeading
                ? accuracyWarning
                  ? t('qibla.calibrationBody')
                  : isAbsolute
                  ? t('qibla.liveSensorBody')
                  : t('qibla.relativeSensorBody')
                : sensorState === 'denied'
                ? t('qibla.sensorDeniedBody')
                : t('qibla.fallbackBody')}
            </p>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {t('qibla.calibrationTip')}
          </p>
        </div>
      </div>
    </TiltCard3D>
  );
};
