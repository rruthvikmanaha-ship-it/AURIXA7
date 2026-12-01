import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Compass, Layers, LocateFixed, Navigation } from 'lucide-react';
import { BUILDINGS, GATE, GPS_DEFAULT } from '../data/campusData';
import { formatEtaMinutesShort, getRouteMetrics, isBuildingElevatorEquipped } from '../lib/wayfinding';

interface SatelliteCampusViewProps {
  selectedId: string;
  originId: string;
  accessibilityView: boolean;
  customDistances?: Record<string, number>;
  onSelectBuilding: (id: string) => void;
  matchedIds?: Set<string>;
}

// Convert blueprint SVG coordinates (900x1000, Gate at 450,955) to Mijar Shobhavana Campus geo coordinates
// Verified center of AIET Mijar Campus: 13.04025 N, 74.967838 E
function svgToLatLng(svgX: number, svgY: number, centerLat: number, centerLng: number): [number, number] {
  const dxMeters = (svgX - 450) * 0.24;
  const dyMeters = (520 - svgY) * 0.24;
  const dLat = dyMeters / 111111;
  const dLng = dxMeters / (111111 * Math.cos((centerLat * Math.PI) / 180));
  return [Number((centerLat + dLat).toFixed(6)), Number((centerLng + dLng).toFixed(6))];
}

export function SatelliteCampusView({
  selectedId,
  originId,
  accessibilityView,
  customDistances,
  onSelectBuilding,
  matchedIds = new Set<string>(),
}: SatelliteCampusViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const labelLayerRef = useRef<L.TileLayer | null>(null);

  const [baseLayerMode, setBaseLayerMode] = useState<'satellite' | 'street'>('satellite');
  const [tileError, setTileError] = useState(false);

  const centerLat = GPS_DEFAULT.lat;
  const centerLng = GPS_DEFAULT.lng;

  const selectedBuilding =
    BUILDINGS.find((b) => b.id === selectedId) || BUILDINGS.find((b) => b.id === 'new')!;

  const routeMetrics = useMemo(
    () =>
      getRouteMetrics(
        originId,
        selectedBuilding.id,
        1.35,
        0,
        accessibilityView,
        customDistances
      ),
    [originId, selectedBuilding.id, accessibilityView, customDistances]
  );

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = L.map(el, {
      center: [centerLat, centerLng],
      zoom: 18,
      maxZoom: 20,
      minZoom: 15,
      zoomControl: true,
    });

    const satTiles = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Imagery &copy; Esri · AIET Shobhavana Campus, Mijar',
        maxZoom: 20,
        maxNativeZoom: 19,
      }
    );
    satTiles.on('tileerror', () => setTileError(true));
    satTiles.addTo(map);

    const refLabels = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 20,
        maxNativeZoom: 19,
        opacity: 0.85,
      }
    );
    refLabels.addTo(map);

    const overlayGroup = L.layerGroup().addTo(map);

    tileLayerRef.current = satTiles;
    labelLayerRef.current = refLabels;
    layerGroupRef.current = overlayGroup;
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      tileLayerRef.current = null;
      labelLayerRef.current = null;
    };
  }, [centerLat, centerLng]);

  // Switch between Satellite & Street map layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
      labelLayerRef.current = null;
    }

    if (baseLayerMode === 'satellite') {
      const sat = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Imagery &copy; Esri · AIET Mijar',
          maxZoom: 20,
          maxNativeZoom: 19,
        }
      ).addTo(map);
      const lbl = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 20, maxNativeZoom: 19, opacity: 0.85 }
      ).addTo(map);
      tileLayerRef.current = sat;
      labelLayerRef.current = lbl;
    } else {
      const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 20,
        maxNativeZoom: 19,
      }).addTo(map);
      tileLayerRef.current = osm;
    }
  }, [baseLayerMode]);

  // Render Campus Fence, Building Pins & Active Route Polyline
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Campus Perimeter Circle
    L.circle([centerLat, centerLng], {
      radius: 170,
      color: '#f59e0b',
      weight: 1.5,
      dashArray: '6 6',
      fillColor: '#0b1f44',
      fillOpacity: 0.06,
    }).addTo(group);

    // Active Walking Route Polyline
    if (routeMetrics.waypoints.length >= 2 && originId !== selectedBuilding.id) {
      const latLngs = routeMetrics.waypoints.map((pt) =>
        svgToLatLng(pt.x, pt.y, centerLat, centerLng)
      );
      L.polyline(latLngs, {
        color: accessibilityView ? '#0d9488' : '#38bdf8',
        weight: 6,
        opacity: 0.92,
        dashArray: accessibilityView ? '10 6' : undefined,
      }).addTo(group);
    }

    // Main Gate Pin
    const gateLatLng = svgToLatLng(GATE.x, GATE.y, centerLat, centerLng);
    const gateIcon = L.divIcon({
      className: 'aiet-sat-pin',
      html: `<div style="background:#0f766e;color:#fff;padding:3px 8px;border-radius:6px;border:2px solid #fff;font:700 11px/1.2 sans-serif;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.45)">Main Gate</div>`,
      iconSize: [86, 24],
      iconAnchor: [43, 12],
    });
    L.marker(gateLatLng, { icon: gateIcon })
      .on('click', () => {
        if (!accessibilityView) onSelectBuilding('gatehouse');
      })
      .addTo(group);

    // Building Pins
    for (const b of BUILDINGS) {
      const dimmed = accessibilityView && !isBuildingElevatorEquipped(b.id);
      const isSelected = b.id === selectedBuilding.id;
      const isOrigin = b.id === originId && originId !== selectedBuilding.id;
      const isMatched = matchedIds.has(b.id);
      const [bLat, bLng] = svgToLatLng(b.x + b.w / 2, b.y + b.h / 2, centerLat, centerLng);

      const bg = isSelected
        ? '#2563eb'
        : isOrigin
          ? '#0d9488'
          : isMatched
            ? '#d97706'
            : '#0f172a';
      const border = isSelected ? '#fde047' : '#ffffff';
      const opacity = dimmed ? 0.42 : 1;

      const pinIcon = L.divIcon({
        className: 'aiet-sat-pin',
        html: `<div style="opacity:${opacity};background:${bg};color:#fff;padding:4px 9px;border-radius:7px;border:2px solid ${border};font:700 11px/1.2 sans-serif;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,0.5);cursor:${dimmed ? 'not-allowed' : 'pointer'}">${b.name}${isSelected ? ' ★' : ''}</div>`,
        iconSize: [140, 26],
        iconAnchor: [70, 13],
      });

      const marker = L.marker([bLat, bLng], { icon: pinIcon });
      marker.bindTooltip(`${b.name} (${b.code}) · ${b.summary}`, { direction: 'top' });
      marker.on('click', () => {
        if (!dimmed) onSelectBuilding(b.id);
      });
      marker.addTo(group);
    }
  }, [
    centerLat,
    centerLng,
    selectedBuilding.id,
    originId,
    accessibilityView,
    matchedIds,
    routeMetrics.waypoints,
    onSelectBuilding,
  ]);

  const handleRecenter = () => {
    mapRef.current?.setView([centerLat, centerLng], 18, { animate: true });
  };

  return (
    <div className="relative w-full h-[540px] sm:h-[580px] rounded-md border border-slate-300/80 bg-[#0b1f44] overflow-hidden">
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Top Overlay Toolbar */}
      <div className="pointer-events-none absolute top-3 left-12 right-3 z-[400] flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto inline-flex items-center gap-2 rounded-lg border border-amber-400/40 bg-[#0b1f44]/90 px-3 py-1.5 text-white shadow-md backdrop-blur-sm text-xs">
          <Compass className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="font-semibold">AIET Shobhavana Campus, Mijar</span>
          <span className="hidden sm:inline font-mono text-[11px] text-amber-200 tabular-nums">
            {centerLat.toFixed(5)}° N, {centerLng.toFixed(6)}° E
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-white/20 bg-[#0b1f44]/90 p-0.5 backdrop-blur-sm">
            <button
              type="button"
              onClick={() => setBaseLayerMode('satellite')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold transition cursor-pointer ${
                baseLayerMode === 'satellite'
                  ? 'bg-amber-400 text-[#0b1f44]'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3" />
              Satellite
            </button>
            <button
              type="button"
              onClick={() => setBaseLayerMode('street')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold transition cursor-pointer ${
                baseLayerMode === 'street'
                  ? 'bg-sky-400 text-[#0b1f44]'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              Street Map
            </button>
          </div>

          <button
            type="button"
            onClick={handleRecenter}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/20 bg-[#0b1f44]/90 text-white text-[11px] font-bold hover:bg-[#163469] cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5 text-amber-300" />
            Recenter
          </button>
        </div>
      </div>

      {/* Bottom Selected Building & Navigation Readout */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-[400] flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto rounded-lg border border-white/15 bg-[#0b1f44]/92 px-3 py-2 text-white shadow-lg backdrop-blur-sm flex flex-wrap items-center gap-2 text-xs">
          <Navigation className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="font-bold">{selectedBuilding.name}</span>
          <span className="font-mono text-[11px] text-amber-300">({selectedBuilding.code})</span>
          {routeMetrics.distanceMeters > 0 && (
            <span className="font-mono text-[11px] text-emerald-300 tabular-nums">
              · {routeMetrics.distanceMeters} m ({formatEtaMinutesShort(routeMetrics.etaSeconds)})
            </span>
          )}
        </div>

        {tileError && (
          <div className="pointer-events-auto rounded-lg border border-amber-400/50 bg-[#0b1f44]/95 px-2.5 py-1 text-[11px] text-amber-200">
            Satellite tile host limited here — switch to Street Map or 2D Map if tiles hesitate.
          </div>
        )}
      </div>
    </div>
  );
}
