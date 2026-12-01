import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Compass, LocateFixed, Save } from 'lucide-react';
import { GPS_DEFAULT } from '../data/campusData';
import { AppLogger } from '../lib/logger';
import { saveCampusConfigDoc } from '../services/firestoreService';
import type { CampusConfig } from '../types/campus';

interface LiveGpsViewProps {
  config: CampusConfig | null;
  uid: string;
  canManage: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function LiveGpsView({ config, uid, canManage, onToast }: LiveGpsViewProps) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const [lat, setLat] = useState<number>(config?.gpsLat ?? GPS_DEFAULT.lat);
  const [lng, setLng] = useState<number>(config?.gpsLng ?? GPS_DEFAULT.lng);
  const [radius, setRadius] = useState<number>(config?.gpsRadius ?? GPS_DEFAULT.radius);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (config?.gpsLat !== undefined) setLat(config.gpsLat);
    if (config?.gpsLng !== undefined) setLng(config.gpsLng);
    if (config?.gpsRadius !== undefined) setRadius(config.gpsRadius);
  }, [config?.gpsLat, config?.gpsLng, config?.gpsRadius]);

  useEffect(() => {
    const el = mapRef.current;
    if (!el) return;
    let mapInstance: L.Map | null = null;
    try {
      const map = L.map(el).setView([lat, lng], 17);
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Imagery &copy; Esri · AIET Mijar',
          maxZoom: 19,
        }
      ).addTo(map);
      L.circle([lat, lng], {
        color: '#1F3D2B',
        fillColor: '#16A34A',
        fillOpacity: 0.14,
        radius,
      }).addTo(map);
      const markerIcon = L.divIcon({
        className: 'aiet-gps-pin',
        html: `<div style="background:#1F3D2B;color:#fff;padding:3px 8px;border-radius:6px;border:2px solid #fff;font:700 11px/1.2 sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.4)">AIET Mijar</div>`,
        iconSize: [86, 24],
        iconAnchor: [43, 12],
      });
      L.marker([lat, lng], { icon: markerIcon })
        .addTo(map)
        .bindPopup(`AIET Campus Geofence (${radius}m)`);
      mapInstance = map;
      setMapReady(true);
      setMapError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      AppLogger.warn('LiveGpsView', `Leaflet initialization fallback: ${msg}`);
      setMapError('Interactive satellite tile map unavailable; GPS coordinate tools remain active.');
    }

    return () => {
      if (mapInstance) {
        try {
          mapInstance.remove();
        } catch {
          // ignore teardown errors
        }
      }
    };
  }, [lat, lng, radius]);

  const handleUseMyLocation = () => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      onToast('Live GPS requires an HTTPS connection.', 'error');
      return;
    }
    if (!navigator.geolocation) {
      onToast('Geolocation is not supported in this browser.', 'error');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setLocating(false);
        onToast('GPS coordinates captured from device sensor.', 'success');
      },
      (err) => {
        setLocating(false);
        AppLogger.warn('LiveGpsView.geolocation', err.message);
        const friendly =
          err.code === 1
            ? 'Location permission denied. Enable location access in your browser site settings.'
            : err.code === 2
              ? 'Device GPS position is currently unavailable.'
              : err.code === 3
                ? 'GPS lookup timed out. Please retry outdoors or near a window.'
                : err.message;
        onToast(friendly, 'error');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSave = async () => {
    if (!canManage) {
      onToast('Only campus administrators can save campus GPS calibration.', 'error');
      return;
    }
    setSaving(true);
    try {
      await saveCampusConfigDoc(uid, {
        gpsLat: lat,
        gpsLng: lng,
        gpsRadius: radius,
        gpsCalibrated: true,
      });
      onToast('Campus GPS coordinates saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update GPS settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Compass className="w-5 h-5 text-[#1F3D2B]" />
            Live Campus GPS Map &amp; Geofence
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">{GPS_DEFAULT.name}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUseMyLocation}
            disabled={locating}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
          >
            <LocateFixed className="w-4 h-4 text-[#1F3D2B]" />
            {locating ? 'Locating...' : 'Use Current GPS'}
          </button>
          {canManage && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1F3D2B] text-white text-xs font-semibold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save GPS Calibration'}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <label className="block text-xs font-semibold text-slate-500">Latitude</label>
          <input
            type="number"
            step="0.000001"
            value={lat}
            onChange={(e) => setLat(Number(e.target.value) || GPS_DEFAULT.lat)}
            className="w-full font-mono text-sm font-semibold text-slate-900 border border-slate-200 rounded-md px-2.5 py-1.5 tabular-nums"
          />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <label className="block text-xs font-semibold text-slate-500">Longitude</label>
          <input
            type="number"
            step="0.000001"
            value={lng}
            onChange={(e) => setLng(Number(e.target.value) || GPS_DEFAULT.lng)}
            className="w-full font-mono text-sm font-semibold text-slate-900 border border-slate-200 rounded-md px-2.5 py-1.5 tabular-nums"
          />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
          <label className="block text-xs font-semibold text-slate-500">Geofence Radius (m)</label>
          <input
            type="number"
            min={50}
            max={5000}
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value) || 500)}
            className="w-full font-mono text-sm font-semibold text-slate-900 border border-slate-200 rounded-md px-2.5 py-1.5 tabular-nums"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {mapError ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">{mapError}</p>
            <p className="text-xs font-mono text-slate-500 tabular-nums">
              Active Coordinates: {lat.toFixed(6)}, {lng.toFixed(6)} · Radius: {radius}m
            </p>
          </div>
        ) : (
          <div className="relative">
            {!mapReady && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-50 text-xs font-medium text-slate-500 z-10">
                Loading campus satellite map...
              </div>
            )}
            <div ref={mapRef} className="w-full h-[420px]" />
          </div>
        )}
      </div>
    </div>
  );
}
