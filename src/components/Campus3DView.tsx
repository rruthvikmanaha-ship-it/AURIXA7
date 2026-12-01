import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Accessibility,
  Building2,
  ChevronDown,
  ChevronUp,
  Compass,
  DoorOpen,
  Eye,
  Layers,
  Navigation,
  RotateCcw,
  Smartphone,
  Tag,
} from 'lucide-react';
import { BUILDINGS, GATE } from '../data/campusData';
import {
  getBuildingInteriorPlan,
  SPACE_CATEGORY_COLORS,
  type InteriorSpace,
} from '../lib/campusInteriors';
import {
  formatEtaMinutesShort,
  getRouteMetrics,
  interpolateAlongPolyline,
  isBuildingElevatorEquipped,
} from '../lib/wayfinding';
import type { BuildingInfo, ClassroomDetail } from '../types/campus';

interface Campus3DViewProps {
  selectedId: string;
  originId: string;
  liveWalkProgress?: number | null;
  accessibilityView: boolean;
  onToggleAccessibilityView?: (next: boolean) => void;
  customDistances?: Record<string, number>;
  classroomDetails?: ClassroomDetail[];
  onSelectBuilding: (id: string) => void;
  matchedIds?: Set<string>;
}

type CameraPreset = 'aerial' | 'top' | 'street' | 'building';
type BuildingSide = 'front' | 'right' | 'back' | 'left';

const WORLD_SCALE = 0.1;
const toWorldX = (svgX: number) => (svgX - 450) * WORLD_SCALE;
const toWorldZ = (svgY: number) => (svgY - 500) * WORLD_SCALE;

// Module-level reusable math helpers (zero GC inside render loop)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _colorTmp = new THREE.Color();

function createWindowFacadeTexture(baseHex: string, floorsCount: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 256);

  const rows = Math.max(2, floorsCount);
  const rowH = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    // Crisp cream architectural floor band
    ctx.fillStyle = 'rgba(120, 95, 70, 0.14)';
    ctx.fillRect(0, y0, 512, Math.max(4, rowH * 0.16));

    // Recessed dark-glass window bays with white mullions
    const cols = 10;
    const padX = 10;
    const winW = (512 - padX * (cols + 1)) / cols;
    const winH = rowH * 0.56;
    const winY = y0 + rowH * 0.28;
    for (let c = 0; c < cols; c++) {
      const wx = padX + c * (winW + padX);
      ctx.fillStyle = '#262b34';
      ctx.fillRect(wx, winY, winW, winH);
      ctx.fillStyle = 'rgba(186, 230, 253, 0.26)';
      ctx.fillRect(wx + 2, winY + 2, winW * 0.44, winH - 4);
      ctx.strokeStyle = 'rgba(245, 240, 230, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(wx, winY, winW, winH);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createSolarArrayTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 2;
  for (let x = 0; x <= 256; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  for (let y = 0; y <= 256; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createSportsGroundTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#cfa97a';
  ctx.fillRect(0, 0, 512, 384);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(100,65,30,0.05)';
    ctx.fillRect((i * 89) % 512, (i * 151) % 384, 3, 3);
  }
  // Court perimeter and volleyball center line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 4;
  ctx.strokeRect(54, 48, 300, 288);
  ctx.beginPath();
  ctx.moveTo(204, 48);
  ctx.lineTo(204, 336);
  ctx.moveTo(150, 48);
  ctx.lineTo(150, 336);
  ctx.moveTo(258, 48);
  ctx.lineTo(258, 336);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createParkingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#434a54';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle asphalt grain
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let i = 0; i < 600; i++) {
    ctx.fillRect((i * 73) % 512, (i * 137) % 256, 2, 2);
  }

  // White parking bay lines
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 496, 240);
  const bays = 8;
  const bayW = 496 / bays;
  for (let i = 1; i < bays; i++) {
    const x = 8 + i * bayW;
    ctx.beginPath();
    ctx.moveTo(x, 12);
    ctx.lineTo(x, 96);
    ctx.moveTo(x, 160);
    ctx.lineTo(x, 244);
    ctx.stroke();
  }
  // Center drive lane dashed yellow
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 3;
  ctx.setLineDash([16, 12]);
  ctx.beginPath();
  ctx.moveTo(16, 128);
  ctx.lineTo(496, 128);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoadAsphaltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#484f59';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let i = 0; i < 450; i++) {
    ctx.fillRect((i * 53) % 256, (i * 97) % 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  return tex;
}

function createTextSprite(
  title: string,
  subtitle?: string,
  bgHex = '#0f172a',
  borderHex = '#94a3b8'
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = subtitle ? 112 : 84;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = bgHex;
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 4;
  const r = 18;
  const w = canvas.width - 8;
  const h = canvas.height - 8;
  ctx.beginPath();
  ctx.moveTo(4 + r, 4);
  ctx.lineTo(4 + w - r, 4);
  ctx.quadraticCurveTo(4 + w, 4, 4 + w, 4 + r);
  ctx.lineTo(4 + w, 4 + h - r);
  ctx.quadraticCurveTo(4 + w, 4 + h, 4 + w - r, 4 + h);
  ctx.lineTo(4 + r, 4 + h);
  ctx.quadraticCurveTo(4, 4 + h, 4, 4 + h - r);
  ctx.lineTo(4, 4 + r);
  ctx.quadraticCurveTo(4, 4, 4 + r, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, canvas.width / 2, subtitle ? 38 : canvas.height / 2);

  if (subtitle) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(subtitle, canvas.width / 2, 76);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(9.2, subtitle ? 2.7 : 2.0, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function getBuildingHeight(b: BuildingInfo): number {
  switch (b.id) {
    case 'new':
      return 11.5; // 5 floors
    case 'main':
      return 7.6; // 3 floors
    case 'admin':
      return 7.2; // 3 floors
    case 'library':
      return 5.4; // 2 floors
    case 'old':
      return 5.0; // 2 floors
    case 'canteen':
      return 3.4; // 1 floor
    case 'gatehouse':
    default:
      return 2.6;
  }
}

function getBuildingFloorsCount(b: BuildingInfo): number {
  switch (b.id) {
    case 'new':
      return 5;
    case 'main':
    case 'admin':
      return 3;
    case 'library':
    case 'old':
      return 2;
    default:
      return 1;
  }
}

export function Campus3DView({
  selectedId,
  originId,
  liveWalkProgress = null,
  accessibilityView,
  onToggleAccessibilityView,
  customDistances,
  classroomDetails = [],
  onSelectBuilding,
  matchedIds = new Set<string>(),
}: Campus3DViewProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('aerial');
  const [insideMode, setInsideMode] = useState(false);
  const [selectedFloorIdx, setSelectedFloorIdx] = useState(0);
  const [selectedRoom, setSelectedRoom] = useState<InteriorSpace | null>(null);
  const [showLabels, setShowLabels] = useState(true);

  // Mobile Gyroscope opt-in state (never activated without explicit click/permission)
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroStatus, setGyroStatus] = useState<string | null>(null);
  const gyroBaselineRef = useRef<{ alpha: number; beta: number } | null>(null);
  const gyroOffsetRef = useRef<{ dAzimuth: number; dPolar: number }>({ dAzimuth: 0, dPolar: 0 });

  const selectedBuilding = useMemo(
    () => BUILDINGS.find((b) => b.id === selectedId) || BUILDINGS.find((b) => b.id === 'new')!,
    [selectedId]
  );

  const interiorPlan = useMemo(
    () => getBuildingInteriorPlan(selectedBuilding.id, classroomDetails),
    [selectedBuilding.id, classroomDetails]
  );

  const activeFloor = useMemo(
    () => interiorPlan.floors[selectedFloorIdx] || interiorPlan.floors[0],
    [interiorPlan, selectedFloorIdx]
  );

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

  // Reset floor index when switching buildings
  useEffect(() => {
    setSelectedFloorIdx(0);
    setSelectedRoom(null);
  }, [selectedBuilding.id]);

  // Keep latest callbacks/props in refs so the Three.js scene mounts ONCE cleanly
  const propsRef = useRef({
    selectedId: selectedBuilding.id,
    originId,
    accessibilityView,
    insideMode,
    showLabels,
    selectedFloorIdx,
    selectedRoomId: selectedRoom?.id || null,
    classroomDetails,
    matchedIds,
    waypoints: routeMetrics.waypoints,
    liveWalkProgress,
    onSelectBuilding,
    onSelectRoom: setSelectedRoom,
  });
  propsRef.current = {
    selectedId: selectedBuilding.id,
    originId,
    accessibilityView,
    insideMode,
    showLabels,
    selectedFloorIdx,
    selectedRoomId: selectedRoom?.id || null,
    classroomDetails,
    matchedIds,
    waypoints: routeMetrics.waypoints,
    liveWalkProgress,
    onSelectBuilding,
    onSelectRoom: setSelectedRoom,
  };

  // Three.js imperative controller refs
  const sceneHandlesRef = useRef<{
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    requestRender: () => void;
    focusCamera: (pos: THREE.Vector3, target: THREE.Vector3) => void;
    syncCampusOverlay: () => void;
    rebuildInteriorStage: () => void;
  } | null>(null);

  const computePresetTargets = useCallback(
    (preset: CameraPreset, side: BuildingSide = 'front') => {
      const b = selectedBuilding;
      const bx = toWorldX(b.x + b.w / 2);
      const bz = toWorldZ(b.y + b.h / 2);
      const bh = getBuildingHeight(b);

      if (preset === 'top') {
        return {
          pos: new THREE.Vector3(0, 112, 6),
          target: new THREE.Vector3(0, 0, 0),
        };
      }
      if (preset === 'street') {
        const gx = toWorldX(GATE.x);
        const gz = toWorldZ(GATE.y) + 4;
        return {
          pos: new THREE.Vector3(gx, 3.2, gz),
          target: new THREE.Vector3(0, 3.5, 4),
        };
      }
      if (preset === 'building') {
        const dist = Math.max(b.w, b.h) * WORLD_SCALE * 1.15 + 14;
        const elev = bh * 0.9 + 8;
        let dx = 0;
        let dz = dist;
        if (side === 'right') {
          dx = dist;
          dz = 0;
        } else if (side === 'back') {
          dx = 0;
          dz = -dist;
        } else if (side === 'left') {
          dx = -dist;
          dz = 0;
        }
        return {
          pos: new THREE.Vector3(bx + dx, elev, bz + dz),
          target: new THREE.Vector3(bx, bh * 0.45, bz),
        };
      }
      // 'aerial' default
      return {
        pos: new THREE.Vector3(42, 48, 72),
        target: new THREE.Vector3(-2, 2, 2),
      };
    },
    [selectedBuilding]
  );

  // Initialize Three.js Scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || '');
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL initialization failed.');
      return;
    }

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(320, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    container.innerHTML = '';
    container.appendChild(canvas);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('3D graphics context was paused by the browser.');
    };
    const onContextRestored = () => {
      setWebglError(null);
      requestRender();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xebe2ce);
    scene.fog = new THREE.Fog(0xebe2ce, 110, 240);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.4, 420);
    camera.position.set(42, 48, 72);

    const controls = new OrbitControls(camera, canvas);
    controls.target.set(-2, 2, 2);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 8;
    controls.maxDistance = 138;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.screenSpacePanning = false;
    controls.update();

    // Golden-hour outdoor sunlight matching the warm AIET Mijar aerial rendering
    const hemiLight = new THREE.HemisphereLight(0xfff1d6, 0x3b5832, 0.92);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffe6bd, 2.05);
    sunLight.position.set(-48, 68, 44);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 200;
    const d = 68;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xfde68a, 0.45);
    rimLight.position.set(52, 28, -46);
    scene.add(rimLight);

    // Disposable resource registry
    const disposables: Array<{ dispose: () => void }> = [envRT];
    const track = <T extends { dispose: () => void }>(res: T): T => {
      disposables.push(res);
      return res;
    };

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const asphaltTex = track(createRoadAsphaltTexture());
    asphaltTex.anisotropy = maxAniso;
    const parkingTex = track(createParkingTexture());
    parkingTex.anisotropy = maxAniso;
    const solarTex = track(createSolarArrayTexture());
    solarTex.anisotropy = maxAniso;
    const sportsTex = track(createSportsGroundTexture());
    sportsTex.anisotropy = maxAniso;

    // ── CAMPUS EXTERIOR GROUP ───────────────────────────────────────────
    const campusGroup = new THREE.Group();
    scene.add(campusGroup);

    // Lush Mijar forest floor + distant Western Ghats green hills
    const outerGroundGeo = track(new THREE.PlaneGeometry(380, 380));
    const outerGroundMat = track(
      new THREE.MeshStandardMaterial({ color: 0x3e6234, roughness: 0.96, metalness: 0 })
    );
    const outerGround = new THREE.Mesh(outerGroundGeo, outerGroundMat);
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.08;
    outerGround.receiveShadow = true;
    campusGroup.add(outerGround);

    // Rolling distant hills on north/east/west horizon
    const hillMat = track(
      new THREE.MeshStandardMaterial({ color: 0x4b7042, roughness: 0.95, metalness: 0 })
    );
    const hillSpecs: Array<[number, number, number, number, number]> = [
      [-55, -108, 52, 22, 28],
      [0, -115, 68, 28, 32],
      [62, -104, 56, 24, 30],
      [-105, -55, 42, 18, 38],
      [108, -45, 44, 19, 38],
    ];
    hillSpecs.forEach(([hx, hz, rx, ry, rz]) => {
      const hillGeo = track(new THREE.SphereGeometry(1, 18, 12));
      const hill = new THREE.Mesh(hillGeo, hillMat);
      hill.scale.set(rx, ry, rz);
      hill.position.set(hx, -2, hz);
      campusGroup.add(hill);
    });

    // Campus main paved courtyard base
    const campusPadGeo = track(new THREE.BoxGeometry(92, 0.2, 102));
    const campusPadMat = track(
      new THREE.MeshStandardMaterial({ color: 0xd9d3c3, roughness: 0.9, metalness: 0 })
    );
    const campusPad = new THREE.Mesh(campusPadGeo, campusPadMat);
    campusPad.position.set(0, -0.1, 0);
    campusPad.receiveShadow = true;
    campusGroup.add(campusPad);

    // Sandy Sports / Volleyball Ground + Terracotta-Roofed Sports Pavilion (Central Lawn zone)
    const sportsCourtGeo = track(new THREE.BoxGeometry(30, 0.14, 24));
    const sportsCourtMat = track(
      new THREE.MeshStandardMaterial({ map: sportsTex, roughness: 0.92, metalness: 0 })
    );
    const sportsCourt = new THREE.Mesh(sportsCourtGeo, sportsCourtMat);
    sportsCourt.position.set(toWorldX(675), 0.02, toWorldZ(735));
    sportsCourt.receiveShadow = true;
    campusGroup.add(sportsCourt);

    const pavilionRoofMat = track(
      new THREE.MeshStandardMaterial({ color: 0xb84844, roughness: 0.65, metalness: 0.08 })
    );
    const pavilionWallMat = track(
      new THREE.MeshStandardMaterial({ color: 0xefe7d6, roughness: 0.72 })
    );
    const pavilionBase = new THREE.Mesh(track(new THREE.BoxGeometry(4.8, 2.2, 16)), pavilionWallMat);
    pavilionBase.position.set(toWorldX(815), 1.1, toWorldZ(745));
    pavilionBase.castShadow = !isSoftwareGl;
    const pavilionRoof = new THREE.Mesh(track(new THREE.ConeGeometry(4.2, 1.8, 4)), pavilionRoofMat);
    pavilionRoof.scale.set(1.1, 1, 2.9);
    pavilionRoof.rotation.y = Math.PI / 4;
    pavilionRoof.position.set(toWorldX(815), 3.0, toWorldZ(745));
    pavilionRoof.castShadow = !isSoftwareGl;
    campusGroup.add(pavilionBase, pavilionRoof);

    // Road Network matching 2D SVG roads
    const roadMat = track(
      new THREE.MeshStandardMaterial({
        map: asphaltTex,
        color: 0x6b7280,
        roughness: 0.85,
        metalness: 0.04,
      })
    );
    const dashMat = track(
      new THREE.MeshStandardMaterial({ color: 0xfde047, roughness: 0.6, metalness: 0 })
    );

    const addRoadRibbon = (pts: Array<[number, number]>, widthUnits: number) => {
      const curvePts = pts.map(([sx, sy]) => new THREE.Vector3(toWorldX(sx), 0.06, toWorldZ(sy)));
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const samples = 36;
      const frames = curve.computeFrenetFrames(samples, false);
      const positions: number[] = [];
      const indices: number[] = [];
      const uvs: number[] = [];
      const halfW = widthUnits / 2;

      for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const p = curve.getPointAt(t);
        const tangent = frames.tangents[i];
        const sideX = -tangent.z;
        const sideZ = tangent.x;
        positions.push(p.x + sideX * halfW, 0.06, p.z + sideZ * halfW);
        positions.push(p.x - sideX * halfW, 0.06, p.z - sideZ * halfW);
        uvs.push(0, t * 6, 1, t * 6);
        if (i < samples) {
          const a = i * 2;
          const b = a + 1;
          const c = a + 2;
          const dIdx = a + 3;
          indices.push(a, b, c, b, dIdx, c);
        }
      }
      const geo = track(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, roadMat);
      mesh.receiveShadow = true;
      campusGroup.add(mesh);

      // Dashed center stripe
      for (let i = 1; i < samples - 1; i += 3) {
        const p1 = curve.getPointAt(i / samples);
        const p2 = curve.getPointAt(Math.min(1, (i + 1.4) / samples));
        const len = p1.distanceTo(p2);
        const dashGeo = track(new THREE.BoxGeometry(0.24, 0.03, len));
        const dash = new THREE.Mesh(dashGeo, dashMat);
        dash.position.set((p1.x + p2.x) / 2, 0.08, (p1.z + p2.z) / 2);
        dash.lookAt(p2.x, 0.08, p2.z);
        campusGroup.add(dash);
      }
    };

    // Main Gate avenue north
    addRoadRibbon(
      [
        [450, 995],
        [450, 680],
        [450, 540],
      ],
      6.4
    );
    // West avenue past MBA / New Building
    addRoadRibbon(
      [
        [450, 660],
        [410, 540],
        [300, 520],
        [95, 520],
      ],
      5.8
    );
    // Northwest avenue past Cafeteria & Mech Block
    addRoadRibbon(
      [
        [300, 520],
        [252, 430],
        [250, 140],
      ],
      4.6
    );
    // Northeast avenue toward Main Building
    addRoadRibbon(
      [
        [450, 600],
        [520, 520],
        [650, 520],
        [840, 520],
      ],
      5.2
    );

    // Parking Lots (Main Gate East Visitor Parking & Main Plaza Faculty Parking)
    const addParkingLot = (svgX: number, svgY: number, w: number, dUnits: number, carCount: number) => {
      const lotGroup = new THREE.Group();
      lotGroup.position.set(toWorldX(svgX), 0.07, toWorldZ(svgY));
      const padGeo = track(new THREE.BoxGeometry(w, 0.06, dUnits));
      const padMat = track(
        new THREE.MeshStandardMaterial({ map: parkingTex, roughness: 0.85, metalness: 0.05 })
      );
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.receiveShadow = true;
      lotGroup.add(pad);

      // Composite 3-part parked cars
      const carColors = [0x3b82f6, 0xe2e8f0, 0x334155, 0x0d9488, 0xd97706];
      for (let i = 0; i < carCount; i++) {
        const carGroup = new THREE.Group();
        const col = i % 4;
        const row = Math.floor(i / 4);
        carGroup.position.set(
          -w * 0.34 + col * (w * 0.22),
          0.04,
          row === 0 ? -dUnits * 0.28 : dUnits * 0.28
        );
        const bodyMat = track(
          new THREE.MeshStandardMaterial({
            color: carColors[i % carColors.length],
            roughness: 0.35,
            metalness: 0.5,
          })
        );
        const body = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.52, 2.5)), bodyMat);
        body.position.y = 0.32;
        body.castShadow = !isSoftwareGl;
        const cabin = new THREE.Mesh(
          track(new THREE.BoxGeometry(1.18, 0.4, 1.35)),
          track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.3 }))
        );
        cabin.position.set(0, 0.72, -0.05);
        const wheelGeo = track(new THREE.CylinderGeometry(0.18, 0.18, 1.48, 10));
        wheelGeo.rotateZ(Math.PI / 2);
        const wheelMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 }));
        const w1 = new THREE.Mesh(wheelGeo, wheelMat);
        w1.position.set(0, 0.18, 0.75);
        const w2 = new THREE.Mesh(wheelGeo, wheelMat);
        w2.position.set(0, 0.18, -0.75);
        carGroup.add(body, cabin, w1, w2);
        lotGroup.add(carGroup);
      }
      campusGroup.add(lotGroup);
    };

    addParkingLot(640, 915, 16, 9.5, 6); // Main Gate Visitor Parking
    addParkingLot(680, 465, 15, 8.5, 5); // Main Plaza Faculty Parking

    // Yellow AIET Campus Buses parked along the central plaza & entrance lane (from aerial photo)
    const busBodyMat = track(
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.38, metalness: 0.25 })
    );
    const busGlassMat = track(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2, metalness: 0.4 })
    );
    const busSlots: Array<[number, number, number]> = [
      [530, 445, 0.22],
      [560, 445, 0.22],
      [625, 445, -0.22],
      [785, 480, 1.57],
      [410, 915, 0.15],
    ];
    busSlots.forEach(([bsx, bsy, rotY]) => {
      const busGroup = new THREE.Group();
      busGroup.position.set(toWorldX(bsx), 0.12, toWorldZ(bsy));
      busGroup.rotation.y = rotY;
      const hull = new THREE.Mesh(track(new THREE.BoxGeometry(1.7, 1.35, 4.4)), busBodyMat);
      hull.position.y = 0.82;
      hull.castShadow = !isSoftwareGl;
      const winBand = new THREE.Mesh(track(new THREE.BoxGeometry(1.74, 0.42, 4.1)), busGlassMat);
      winBand.position.y = 1.05;
      busGroup.add(hull, winBand);
      campusGroup.add(busGroup);
    });

    // Iconic AIET Main Gate Entrance Arch (clean architecture, NO floating text sprite)
    const gateArchGroup = new THREE.Group();
    gateArchGroup.position.set(toWorldX(GATE.x), 0, toWorldZ(GATE.y + 22));
    const pillarMat = track(new THREE.MeshStandardMaterial({ color: 0xefe7d6, roughness: 0.7 }));
    const terracottaMat = track(
      new THREE.MeshStandardMaterial({ color: 0xb84844, roughness: 0.62, metalness: 0.08 })
    );
    [-4.2, 4.2].forEach((px) => {
      const pillar = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 4.4, 1.1)), pillarMat);
      pillar.position.set(px, 2.2, 0);
      pillar.castShadow = !isSoftwareGl;
      const cap = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.4, 1.4)), terracottaMat);
      cap.position.set(px, 4.5, 0);
      gateArchGroup.add(pillar, cap);
    });
    const archBeam = new THREE.Mesh(track(new THREE.BoxGeometry(10.2, 1.0, 1.2)), pillarMat);
    archBeam.position.set(0, 4.6, 0);
    archBeam.castShadow = !isSoftwareGl;
    const archTrim = new THREE.Mesh(track(new THREE.BoxGeometry(10.6, 0.35, 1.4)), terracottaMat);
    archTrim.position.set(0, 5.25, 0);
    gateArchGroup.add(archBeam, archTrim);
    campusGroup.add(gateArchGroup);

    // ── COMPOSITE 3D BUILDINGS (EXACT AERIAL CREAM + TERRACOTTA + SOLAR STYLE, NO TEXT) ──
    const clickableMeshes: THREE.Object3D[] = [];
    const buildingVisuals = new Map<
      string,
      {
        group: THREE.Group;
        ringMesh: THREE.Mesh;
        ringMat: THREE.MeshBasicMaterial;
        labelSprite: THREE.Sprite;
        liftBeacon?: THREE.Mesh;
        materials: THREE.MeshStandardMaterial[];
      }
    >();

    const solarMat = track(
      new THREE.MeshStandardMaterial({ map: solarTex, roughness: 0.22, metalness: 0.45 })
    );
    const crimsonAccentMat = track(
      new THREE.MeshStandardMaterial({ color: 0x7c2d23, roughness: 0.6, metalness: 0.1 })
    );

    for (const b of BUILDINGS) {
      const bGroup = new THREE.Group();
      const cx = toWorldX(b.x + b.w / 2);
      const cz = toWorldZ(b.y + b.h / 2);
      const bw = b.w * WORLD_SCALE;
      const bd = b.h * WORLD_SCALE;
      const bh = getBuildingHeight(b);
      const floorsCount = getBuildingFloorsCount(b);

      bGroup.position.set(cx, 0, cz);
      bGroup.userData.buildingId = b.id;

      // Uniform warm ivory/cream facade matching the AIET aerial reference
      const facadeTex = track(createWindowFacadeTexture('#efe7d6', floorsCount));
      facadeTex.anisotropy = maxAniso;

      const wallMat = track(
        new THREE.MeshStandardMaterial({
          map: facadeTex,
          color: 0xffffff,
          roughness: 0.6,
          metalness: 0.05,
          transparent: true,
          opacity: 1,
        })
      );
      const plinthMat = track(
        new THREE.MeshStandardMaterial({
          color: 0x78716c,
          roughness: 0.85,
          metalness: 0.04,
          transparent: true,
          opacity: 1,
        })
      );
      const roofMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xb84844,
          roughness: 0.64,
          metalness: 0.08,
          transparent: true,
          opacity: 1,
        })
      );
      const glassMat = track(
        new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          roughness: 0.16,
          metalness: 0.42,
          transparent: true,
          opacity: 0.88,
        })
      );
      const canopyMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xb84844,
          roughness: 0.65,
          metalness: 0.1,
          transparent: true,
          opacity: 1,
        })
      );

      // 1. Plinth base (grounded at y=0)
      const plinth = new THREE.Mesh(track(new THREE.BoxGeometry(bw + 0.6, 0.5, bd + 0.6)), plinthMat);
      plinth.position.y = 0.25;
      plinth.receiveShadow = true;
      bGroup.add(plinth);

      if (b.id === 'main') {
        // Iconic U-shaped / twin-wing Main Complex with central pediment bridge & rooftop solar
        const wingW = bw * 0.34;
        const wingD = bd * 0.96;
        const leftWing = new THREE.Mesh(track(new THREE.BoxGeometry(wingW, bh, wingD)), wallMat);
        leftWing.position.set(-bw * 0.31, 0.5 + bh / 2, 0);
        leftWing.castShadow = !isSoftwareGl;
        leftWing.receiveShadow = true;
        leftWing.userData.buildingId = b.id;

        const rightWing = new THREE.Mesh(track(new THREE.BoxGeometry(wingW, bh, wingD)), wallMat);
        rightWing.position.set(bw * 0.31, 0.5 + bh / 2, 0);
        rightWing.castShadow = !isSoftwareGl;
        rightWing.receiveShadow = true;
        rightWing.userData.buildingId = b.id;

        const centerBridge = new THREE.Mesh(
          track(new THREE.BoxGeometry(bw * 0.34, bh * 0.96, bd * 0.54)),
          wallMat
        );
        centerBridge.position.set(0, 0.5 + bh * 0.48, -bd * 0.12);
        centerBridge.castShadow = !isSoftwareGl;
        centerBridge.userData.buildingId = b.id;

        // Crimson vertical stairwell bays & glass atrium
        const centerAtrium = new THREE.Mesh(
          track(new THREE.BoxGeometry(bw * 0.14, bh * 0.84, 0.8)),
          glassMat
        );
        centerAtrium.position.set(0, 0.5 + bh * 0.42, bd * 0.16);
        const pediment = new THREE.Mesh(track(new THREE.ConeGeometry(bw * 0.18, 2.2, 3)), wallMat);
        pediment.rotation.y = Math.PI;
        pediment.scale.set(1, 1, 0.35);
        pediment.position.set(0, 0.5 + bh + 0.9, bd * 0.12);

        // Twin wing roofs + blue solar panel arrays + barrel skylight ribs
        [-bw * 0.31, bw * 0.31].forEach((wx) => {
          const wingParapet = new THREE.Mesh(
            track(new THREE.BoxGeometry(wingW + 0.3, 0.45, wingD + 0.3)),
            crimsonAccentMat
          );
          wingParapet.position.set(wx, 0.5 + bh + 0.22, 0);
          const solarDeck = new THREE.Mesh(
            track(new THREE.BoxGeometry(wingW * 0.78, 0.18, wingD * 0.76)),
            solarMat
          );
          solarDeck.position.set(wx, 0.5 + bh + 0.55, 0);
          const barrelRib = new THREE.Mesh(
            track(new THREE.CylinderGeometry(wingW * 0.24, wingW * 0.24, wingD * 0.48, 14, 1, false, 0, Math.PI)),
            roofMat
          );
          barrelRib.rotation.z = Math.PI / 2;
          barrelRib.rotation.y = Math.PI / 2;
          barrelRib.position.set(wx, 0.5 + bh + 0.5, 0);
          bGroup.add(wingParapet, solarDeck, barrelRib);
        });

        // Terracotta entrance portico porch
        const porticoRoof = new THREE.Mesh(track(new THREE.ConeGeometry(3.4, 1.6, 4)), roofMat);
        porticoRoof.rotation.y = Math.PI / 4;
        porticoRoof.position.set(0, 3.3, bd * 0.28);
        const porticoCols = new THREE.Mesh(track(new THREE.BoxGeometry(4.0, 2.4, 2.6)), wallMat);
        porticoCols.position.set(0, 1.4, bd * 0.28);

        clickableMeshes.push(leftWing, rightWing, centerBridge);
        bGroup.add(leftWing, rightWing, centerBridge, centerAtrium, pediment, porticoCols, porticoRoof);
      } else {
        // 2. Primary mass
        const mainBody = new THREE.Mesh(track(new THREE.BoxGeometry(bw, bh, bd)), wallMat);
        mainBody.position.y = 0.5 + bh / 2;
        mainBody.castShadow = !isSoftwareGl;
        mainBody.receiveShadow = true;
        mainBody.userData.buildingId = b.id;
        clickableMeshes.push(mainBody);
        bGroup.add(mainBody);

        // Vertical crimson stairwell bay
        const stairStrip = new THREE.Mesh(
          track(new THREE.BoxGeometry(Math.min(bw * 0.24, 3.2), bh * 0.94, 0.5)),
          crimsonAccentMat
        );
        stairStrip.position.set(0, 0.5 + bh * 0.47, bd / 2 + 0.14);
        bGroup.add(stairStrip);

        // 3. Recessed glass entrance lobby strip
        const lobbyW = Math.min(bw * 0.36, 5.8);
        const lobby = new THREE.Mesh(
          track(new THREE.BoxGeometry(lobbyW, Math.min(bh * 0.55, 3.2), 0.7)),
          glassMat
        );
        lobby.position.set(0, 0.5 + Math.min(bh * 0.275, 1.6), bd / 2 + 0.22);
        lobby.userData.buildingId = b.id;
        clickableMeshes.push(lobby);
        bGroup.add(lobby);

        // 4. Terracotta pitched entrance portico canopy
        const canopy = new THREE.Mesh(track(new THREE.ConeGeometry(lobbyW * 0.68, 1.35, 4)), canopyMat);
        canopy.rotation.y = Math.PI / 4;
        canopy.position.set(0, 3.1, bd / 2 + 1.25);
        canopy.castShadow = !isSoftwareGl;
        bGroup.add(canopy);

        // 5. Terracotta Roof Styles matching reference (curved barrel roof on New Building, hipped roof on Mech/Library/MBA)
        if (b.id === 'new') {
          const barrelRoofGeo = track(
            new THREE.CylinderGeometry(bw * 0.56, bw * 0.56, bd + 0.8, 16, 1, false, 0, Math.PI)
          );
          barrelRoofGeo.rotateZ(Math.PI / 2);
          barrelRoofGeo.rotateY(Math.PI / 2);
          const barrelRoof = new THREE.Mesh(barrelRoofGeo, roofMat);
          barrelRoof.scale.set(1, 0.32, 1);
          barrelRoof.position.y = 0.5 + bh;
          barrelRoof.castShadow = !isSoftwareGl;
          barrelRoof.userData.buildingId = b.id;
          clickableMeshes.push(barrelRoof);
          bGroup.add(barrelRoof);
        } else {
          const hippedRoof = new THREE.Mesh(track(new THREE.ConeGeometry(Math.max(bw, bd) * 0.72, 2.1, 4)), roofMat);
          hippedRoof.rotation.y = Math.PI / 4;
          hippedRoof.scale.set(bw / Math.max(bw, bd), 1, bd / Math.max(bw, bd));
          hippedRoof.position.y = 0.5 + bh + 1.05;
          hippedRoof.castShadow = !isSoftwareGl;
          hippedRoof.userData.buildingId = b.id;
          clickableMeshes.push(hippedRoof);
          bGroup.add(hippedRoof);
        }
      }

      // 6. Accessibility Ramp + Lift Beacon for elevator-equipped buildings
      let liftBeacon: THREE.Mesh | undefined;
      if (b.wheelchairAccessible) {
        const ramp = new THREE.Mesh(
          track(new THREE.BoxGeometry(2.2, 0.25, 2.8)),
          track(new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.75 }))
        );
        ramp.position.set(bw * 0.3, 0.2, bd / 2 + 1.2);
        ramp.rotation.x = 0.12;
        bGroup.add(ramp);
      }
      if (b.hasElevator) {
        liftBeacon = new THREE.Mesh(
          track(new THREE.CylinderGeometry(0.65, 0.65, 0.4, 16)),
          track(
            new THREE.MeshStandardMaterial({
              color: 0x14b8a6,
              emissive: 0x0d9488,
              emissiveIntensity: 0.7,
              roughness: 0.3,
            })
          )
        );
        liftBeacon.position.set(bw * 0.32, 0.5 + bh + 1.2, -bd * 0.28);
        liftBeacon.visible = false;
        bGroup.add(liftBeacon);
      }

      // 7. Selection Ground Ring
      const ringGeo = track(new THREE.RingGeometry(Math.max(bw, bd) * 0.62, Math.max(bw, bd) * 0.7, 36));
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = track(
        new THREE.MeshBasicMaterial({
          color: 0x2563eb,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        })
      );
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = 0.14;
      ringMesh.visible = false;
      bGroup.add(ringMesh);

      const labelSprite = createTextSprite(b.name, b.code, '#0b1f44', '#f59e0b');
      labelSprite.position.set(0, bh + 3.8, 0);
      labelSprite.scale.set(10.5, 3.0, 1);
      track(labelSprite.material);
      if (labelSprite.material.map) track(labelSprite.material.map);
      bGroup.add(labelSprite);

      campusGroup.add(bGroup);
      buildingVisuals.set(b.id, {
        group: bGroup,
        ringMesh,
        ringMat,
        labelSprite,
        liftBeacon,
        materials: [wallMat, plinthMat, roofMat, canopyMat],
      });
    }

    // Background Rear-Right Hostel / Academic Wings with Solar Panels (from aerial reference)
    const addBackdropComplex = (wx: number, wz: number, w: number, h: number, dUnits: number) => {
      const grp = new THREE.Group();
      grp.position.set(wx, 0, wz);
      const tex = track(createWindowFacadeTexture('#e8dec9', 4));
      const mat = track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65 }));
      const body = new THREE.Mesh(track(new THREE.BoxGeometry(w, h, dUnits)), mat);
      body.position.y = h / 2;
      body.castShadow = !isSoftwareGl;
      const roofTrim = new THREE.Mesh(track(new THREE.BoxGeometry(w + 0.3, 0.4, dUnits + 0.3)), crimsonAccentMat);
      roofTrim.position.y = h + 0.2;
      const sol = new THREE.Mesh(track(new THREE.BoxGeometry(w * 0.75, 0.15, dUnits * 0.7)), solarMat);
      sol.position.y = h + 0.48;
      grp.add(body, roofTrim, sol);
      campusGroup.add(grp);
    };
    addBackdropComplex(28, -46, 15, 7.2, 10);
    addBackdropComplex(46, -42, 13, 6.8, 12);

    // ── INSTANCED LUSH MIJAR TROPICAL TREES ─────────────────────────────
    const treePositions: Array<[number, number]> = [];
    // Avenue trees framing foreground roads & sports ground
    for (let y = 580; y <= 940; y += 50) {
      treePositions.push([toWorldX(398), toWorldZ(y)]);
      treePositions.push([toWorldX(502), toWorldZ(y)]);
    }
    for (let x = 510; x <= 840; x += 48) {
      treePositions.push([toWorldX(x), toWorldZ(885)]);
    }
    // Dense surrounding tropical forest belt (matching aerial photo)
    for (let i = 0; i < 150; i++) {
      const ang = (i / 150) * Math.PI * 2;
      const ring = i % 3;
      const radX = 50 + ring * 11 + ((i * 7) % 6);
      const radZ = 54 + ring * 10 + ((i * 11) % 6);
      treePositions.push([Math.cos(ang) * radX, Math.sin(ang) * radZ]);
    }

    const trunkGeo = track(new THREE.CylinderGeometry(0.18, 0.3, 2.3, 7));
    trunkGeo.translate(0, 1.15, 0);
    const trunkMat = track(new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.92 }));
    const crownGeo = track(new THREE.DodecahedronGeometry(1.75, 1));
    crownGeo.translate(0, 3.1, 0);
    const crownMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }));

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
    const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treePositions.length);
    trunkInst.castShadow = !isSoftwareGl;
    crownInst.castShadow = !isSoftwareGl;

    const treePalette = [0x24562b, 0x2f6b37, 0x3b7d42, 0x1e4724];
    treePositions.forEach(([tx, tz], idx) => {
      const scaleVar = 0.85 + ((idx * 17) % 45) / 100;
      _dummy.position.set(tx, 0, tz);
      _dummy.rotation.set(0, idx * 0.9, 0);
      _dummy.scale.set(scaleVar, scaleVar, scaleVar);
      _dummy.updateMatrix();
      trunkInst.setMatrixAt(idx, _dummy.matrix);
      crownInst.setMatrixAt(idx, _dummy.matrix);
      _colorTmp.setHex(treePalette[idx % treePalette.length]);
      crownInst.setColorAt(idx, _colorTmp);
    });
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    trunkInst.computeBoundingSphere();
    crownInst.computeBoundingSphere();
    campusGroup.add(trunkInst, crownInst);

    // ── 3D ROUTE PATH & LIVE WALKER BEACON ──────────────────────────────
    const routeGroup = new THREE.Group();
    campusGroup.add(routeGroup);
    let routeMesh: THREE.Mesh | null = null;
    const walkerGroup = new THREE.Group();
    const walkerCore = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.9, 16, 16)),
      track(
        new THREE.MeshStandardMaterial({
          color: 0x0d9488,
          emissive: 0x14b8a6,
          emissiveIntensity: 0.65,
          roughness: 0.25,
        })
      )
    );
    walkerCore.position.y = 1.2;
    const walkerHalo = new THREE.Mesh(
      track(new THREE.RingGeometry(1.1, 1.65, 24)).rotateX(-Math.PI / 2),
      track(
        new THREE.MeshBasicMaterial({
          color: 0x0d9488,
          transparent: true,
          opacity: 0.6,
          side: THREE.DoubleSide,
        })
      )
    );
    walkerHalo.position.y = 0.18;
    walkerGroup.add(walkerCore, walkerHalo);
    walkerGroup.visible = false;
    campusGroup.add(walkerGroup);

    const syncCampusOverlay = () => {
      const {
        selectedId: selId,
        originId: origId,
        accessibilityView: accView,
        matchedIds: matches,
        waypoints,
        liveWalkProgress: walkProg,
      } = propsRef.current;

      for (const b of BUILDINGS) {
        const vis = buildingVisuals.get(b.id);
        if (!vis) continue;
        const isSel = b.id === selId;
        const isOrig = b.id === origId && origId !== selId;
        const isMatch = matches.has(b.id);
        const hasLift = Boolean(b.hasElevator);
        const dimmed = accView && !hasLift;

        vis.materials.forEach((m) => {
          m.opacity = dimmed ? 0.28 : 1;
        });

        if (vis.liftBeacon) {
          vis.liftBeacon.visible = accView && hasLift;
        }
        vis.labelSprite.visible = propsRef.current.showLabels && !dimmed;

        if ((isSel || isOrig || isMatch) && !dimmed) {
          vis.ringMesh.visible = true;
          vis.ringMat.color.setHex(
            accView && hasLift ? 0x0d9488 : isSel ? 0x2563eb : isOrig ? 0x0d9488 : 0xd97706
          );
        } else {
          vis.ringMesh.visible = false;
        }
      }

      // Rebuild 3D wayfinding tube if waypoints changed
      if (routeMesh) {
        routeGroup.remove(routeMesh);
        routeMesh.geometry.dispose();
        (routeMesh.material as THREE.Material).dispose();
        routeMesh = null;
      }

      if (waypoints.length >= 2 && origId !== selId) {
        const pts3d = waypoints.map((pt) => new THREE.Vector3(toWorldX(pt.x), 0.38, toWorldZ(pt.y)));
        const curve = new THREE.CatmullRomCurve3(pts3d, false, 'catmullrom', 0.15);
        const tubeGeo = new THREE.TubeGeometry(curve, 48, 0.36, 8, false);
        const tubeMat = new THREE.MeshStandardMaterial({
          color: accView ? 0x0d9488 : 0x2563eb,
          emissive: accView ? 0x0f766e : 0x1d4ed8,
          emissiveIntensity: 0.45,
          roughness: 0.3,
        });
        routeMesh = new THREE.Mesh(tubeGeo, tubeMat);
        routeGroup.add(routeMesh);
      }

      if (walkProg !== null && walkProg !== undefined && waypoints.length >= 2) {
        const pos2d = interpolateAlongPolyline(waypoints, walkProg);
        walkerGroup.position.set(toWorldX(pos2d.x), 0, toWorldZ(pos2d.y));
        walkerGroup.visible = true;
      } else {
        walkerGroup.visible = false;
      }
    };

    // ── INTERIOR CUTAWAY STAGE GROUP ────────────────────────────────────
    const interiorGroup = new THREE.Group();
    interiorGroup.visible = false;
    scene.add(interiorGroup);
    let interiorClickableMeshes: THREE.Object3D[] = [];
    const interiorDisposables: Array<{ dispose: () => void }> = [];

    const clearInteriorStage = () => {
      while (interiorGroup.children.length > 0) {
        interiorGroup.remove(interiorGroup.children[0]);
      }
      interiorClickableMeshes = [];
      while (interiorDisposables.length > 0) {
        interiorDisposables.pop()?.dispose();
      }
    };

    const rebuildInteriorStage = () => {
      clearInteriorStage();
      const {
        insideMode: inMode,
        selectedId: selId,
        selectedFloorIdx: flIdx,
        selectedRoomId,
        classroomDetails: liveClassrooms,
      } = propsRef.current;

      campusGroup.visible = !inMode;
      interiorGroup.visible = inMode;
      if (!inMode) return;

      const b = BUILDINGS.find((x) => x.id === selId) || BUILDINGS[0];
      const plan = getBuildingInteriorPlan(b.id, liveClassrooms);
      const floor = plan.floors[flIdx] || plan.floors[0];
      const stageW = Math.max(22, b.w * WORLD_SCALE * 1.45);
      const stageD = Math.max(18, b.h * WORLD_SCALE * 1.45);

      // Surrounding soft floor apron
      const apronGeo = new THREE.BoxGeometry(stageW + 6, 0.25, stageD + 6);
      const apronMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.9 });
      interiorDisposables.push(apronGeo, apronMat);
      const apron = new THREE.Mesh(apronGeo, apronMat);
      apron.position.y = -0.15;
      apron.receiveShadow = true;
      interiorGroup.add(apron);

      // Floor slab
      const slabGeo = new THREE.BoxGeometry(stageW, 0.35, stageD);
      const slabMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75 });
      interiorDisposables.push(slabGeo, slabMat);
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.y = 0.1;
      slab.receiveShadow = true;
      interiorGroup.add(slab);

      // Outer glass cutaway perimeter walls
      const shellGeo = new THREE.BoxGeometry(stageW, 3.6, stageD);
      const shellEdges = new THREE.EdgesGeometry(shellGeo);
      const shellLineMat = new THREE.LineBasicMaterial({ color: 0x334155 });
      interiorDisposables.push(shellGeo, shellEdges, shellLineMat);
      const wireframeShell = new THREE.LineSegments(shellEdges, shellLineMat);
      wireframeShell.position.y = 2.05;
      interiorGroup.add(wireframeShell);

      // Individual Spaces (Rooms, Labs, Staff, Corridors, Staircases, Lifts)
      for (const sp of floor.spaces) {
        const rw = Math.max(1.8, sp.nw * stageW * 0.94);
        const rd = Math.max(1.8, sp.nd * stageD * 0.94);
        const rx = sp.nx * stageW;
        const rz = sp.nz * stageD;
        const isSelectedRoom = sp.id === selectedRoomId;
        const catColor = SPACE_CATEGORY_COLORS[sp.category];

        if (sp.category === 'corridor') {
          const corrGeo = new THREE.BoxGeometry(rw, 0.14, rd);
          const corrMat = new THREE.MeshStandardMaterial({
            color: isSelectedRoom ? 0x60a5fa : catColor.threeHex,
            roughness: 0.85,
          });
          interiorDisposables.push(corrGeo, corrMat);
          const corrMesh = new THREE.Mesh(corrGeo, corrMat);
          corrMesh.position.set(rx, 0.34, rz);
          corrMesh.userData.interiorSpace = sp;
          interiorClickableMeshes.push(corrMesh);
          interiorGroup.add(corrMesh);
        } else if (sp.category === 'staircase') {
          const stairGroup = new THREE.Group();
          stairGroup.position.set(rx, 0.3, rz);
          const steps = 6;
          const stepMat = new THREE.MeshStandardMaterial({
            color: isSelectedRoom ? 0xfbbf24 : catColor.threeHex,
            roughness: 0.6,
          });
          interiorDisposables.push(stepMat);
          for (let s = 0; s < steps; s++) {
            const stepGeo = new THREE.BoxGeometry(rw * 0.88, 0.35 + s * 0.32, rd / steps);
            interiorDisposables.push(stepGeo);
            const stepMesh = new THREE.Mesh(stepGeo, stepMat);
            stepMesh.position.set(0, (0.35 + s * 0.32) / 2, -rd / 2 + (s + 0.5) * (rd / steps));
            stepMesh.userData.interiorSpace = sp;
            interiorClickableMeshes.push(stepMesh);
            stairGroup.add(stepMesh);
          }
          interiorGroup.add(stairGroup);
        } else {
          const wallH = sp.category === 'lift' ? 3.2 : 2.3;
          const roomGeo = new THREE.BoxGeometry(rw, wallH, rd);
          const roomMat = new THREE.MeshStandardMaterial({
            color: isSelectedRoom ? 0xf59e0b : catColor.threeHex,
            emissive: isSelectedRoom ? 0xd97706 : 0x000000,
            emissiveIntensity: isSelectedRoom ? 0.35 : 0,
            roughness: sp.category === 'lift' ? 0.25 : 0.55,
            metalness: sp.category === 'lift' ? 0.5 : 0.1,
            transparent: true,
            opacity: 0.9,
          });
          interiorDisposables.push(roomGeo, roomMat);
          const roomMesh = new THREE.Mesh(roomGeo, roomMat);
          roomMesh.position.set(rx, 0.28 + wallH / 2, rz);
          roomMesh.castShadow = !isSoftwareGl;
          roomMesh.userData.interiorSpace = sp;
          interiorClickableMeshes.push(roomMesh);
          interiorGroup.add(roomMesh);
        }

        // Room label badge
        if (sp.category !== 'corridor') {
          const badge = createTextSprite(
            sp.shortCode,
            catColor.label,
            isSelectedRoom ? '#92400e' : '#0f172a',
            catColor.hex
          );
          badge.position.set(rx, sp.category === 'staircase' ? 3.1 : 3.2, rz);
          badge.scale.set(5.4, 1.55, 1);
          interiorDisposables.push(badge.material, badge.material.map!);
          interiorGroup.add(badge);
        }
      }
    };

    // ── COALESCED ON-DEMAND RENDER & SMOOTH CAMERA TRANSITIONS ──────────
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let activeTransition: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
    let lastTime = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed || renderBusy) {
        if (renderBusy) renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        const now = performance.now();
        const delta = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        let needsFollowup = false;

        if (activeTransition) {
          const dampFactor = 1 - Math.exp(-6.5 * delta);
          camera.position.lerp(activeTransition.pos, dampFactor);
          controls.target.lerp(activeTransition.target, dampFactor);
          const distPos = camera.position.distanceTo(activeTransition.pos);
          const distTarget = controls.target.distanceTo(activeTransition.target);
          if (distPos < 0.2 && distTarget < 0.15) {
            camera.position.copy(activeTransition.pos);
            controls.target.copy(activeTransition.target);
            activeTransition = null;
          } else {
            needsFollowup = true;
          }
        }

        const dampingChanged = controls.update();
        if (controls.enableDamping && dampingChanged) {
          needsFollowup = true;
        }

        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsFollowup)) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const focusCamera = (pos: THREE.Vector3, target: THREE.Vector3) => {
      activeTransition = { pos: pos.clone(), target: target.clone() };
      requestRender();
    };

    controls.addEventListener('start', () => {
      activeTransition = null;
    });
    controls.addEventListener('change', requestRender);

    // ── POINTER CLICK RAYCASTING (BUILDINGS & INTERIOR ROOMS) ───────────
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (moved > 7) return; // Dragging / orbiting, not tapping

      const rect = canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      if (propsRef.current.insideMode) {
        const hits = raycaster.intersectObjects(interiorClickableMeshes, false);
        if (hits.length > 0) {
          const sp = hits[0].object.userData.interiorSpace as InteriorSpace | undefined;
          if (sp) {
            propsRef.current.onSelectRoom(sp);
          }
        }
      } else {
        const hits = raycaster.intersectObjects(clickableMeshes, false);
        if (hits.length > 0) {
          const bId = hits[0].object.userData.buildingId as string | undefined;
          if (bId) {
            if (propsRef.current.accessibilityView && !isBuildingElevatorEquipped(bId)) {
              return;
            }
            propsRef.current.onSelectBuilding(bId);
          }
        }
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for crisp responsive sizing inside the layout card
    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(280, Math.floor(entry.contentRect.width));
        const h = Math.max(300, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObs.observe(container);

    // Pre-warm shaders when GPU-accelerated
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    sceneHandlesRef.current = {
      camera,
      controls,
      requestRender,
      focusCamera,
      syncCampusOverlay,
      rebuildInteriorStage,
    };

    syncCampusOverlay();
    requestRender();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObs.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      clearInteriorStage();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      sceneHandlesRef.current = null;
    };
  }, []);

  // Sync building highlights, accessibility dimming, 3D route & walker position
  useEffect(() => {
    const handles = sceneHandlesRef.current;
    if (!handles) return;
    handles.syncCampusOverlay();
    handles.requestRender();
  }, [
    selectedBuilding.id,
    originId,
    accessibilityView,
    showLabels,
    matchedIds,
    routeMetrics.waypoints,
    liveWalkProgress,
  ]);

  const prevInsideModeRef = useRef(false);

  // Sync interior mode & floor rebuild + smooth camera framing when entering/exiting interior mode
  useEffect(() => {
    const handles = sceneHandlesRef.current;
    if (!handles) return;
    handles.rebuildInteriorStage();
    const wasInside = prevInsideModeRef.current;
    prevInsideModeRef.current = insideMode;

    if (insideMode && !wasInside) {
      handles.focusCamera(new THREE.Vector3(0, 22, 24), new THREE.Vector3(0, 1.2, 0));
    } else if (!insideMode && wasInside) {
      const { pos, target } = computePresetTargets('aerial');
      handles.focusCamera(pos, target);
      setCameraPreset('aerial');
    }
    handles.requestRender();
  }, [insideMode, selectedFloorIdx, selectedRoom?.id, selectedBuilding.id, classroomDetails, computePresetTargets]);

  // Keyboard navigation (WASD / Arrow keys to move across campus; H to toggle dock)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const handles = sceneHandlesRef.current;
      if (!handles) return;

      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((p) => !p);
        return;
      }

      const step = 3.2;
      let moveForward = 0;
      let moveRight = 0;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') moveForward = step;
      else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') moveForward = -step;
      else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') moveRight = -step;
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') moveRight = step;
      else return;

      e.preventDefault();
      const { camera, controls, requestRender } = handles;
      camera.getWorldDirection(_vec3A);
      _vec3A.y = 0;
      if (_vec3A.lengthSq() > 0.0001) _vec3A.normalize();
      _vec3B.crossVectors(_vec3A, THREE.Object3D.DEFAULT_UP).normalize();

      camera.position.addScaledVector(_vec3A, moveForward).addScaledVector(_vec3B, moveRight);
      controls.target.addScaledVector(_vec3A, moveForward).addScaledVector(_vec3B, moveRight);
      controls.update();
      requestRender();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Optional Mobile Gyroscope Handler (ONLY runs after explicit user consent)
  useEffect(() => {
    if (!gyroEnabled) {
      gyroBaselineRef.current = null;
      return;
    }

    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (ev.alpha === null || ev.beta === null) return;
      const handles = sceneHandlesRef.current;
      if (!handles) return;

      if (!gyroBaselineRef.current) {
        gyroBaselineRef.current = { alpha: ev.alpha, beta: ev.beta };
        return;
      }

      const dAlpha = ((ev.alpha - gyroBaselineRef.current.alpha + 540) % 360) - 180;
      const dBeta = THREE.MathUtils.clamp(ev.beta - gyroBaselineRef.current.beta, -35, 35);
      const nextAz = THREE.MathUtils.degToRad(dAlpha * 0.45);
      const nextPol = THREE.MathUtils.degToRad(dBeta * 0.35);

      const deltaAz = nextAz - gyroOffsetRef.current.dAzimuth;
      const deltaPol = nextPol - gyroOffsetRef.current.dPolar;
      gyroOffsetRef.current = { dAzimuth: nextAz, dPolar: nextPol };

      const { camera, controls, requestRender } = handles;
      const offset = camera.position.clone().sub(controls.target);
      const spherical = new THREE.Spherical().setFromVector3(offset);
      spherical.theta -= deltaAz;
      spherical.phi = THREE.MathUtils.clamp(spherical.phi - deltaPol, 0.12, Math.PI / 2 - 0.05);
      offset.setFromSpherical(spherical);
      camera.position.copy(controls.target).add(offset);
      controls.update();
      requestRender();
    };

    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, [gyroEnabled]);

  const handleToggleGyro = async () => {
    if (gyroEnabled) {
      setGyroEnabled(false);
      setGyroStatus(null);
      return;
    }

    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setGyroStatus('Gyroscope sensor is not available on this device.');
      return;
    }

    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri.requestPermission === 'function') {
      try {
        const perm = await devOri.requestPermission();
        if (perm !== 'granted') {
          setGyroStatus('Motion sensor permission declined.');
          return;
        }
      } catch {
        setGyroStatus('Could not obtain device orientation permission.');
        return;
      }
    }

    gyroBaselineRef.current = null;
    gyroOffsetRef.current = { dAzimuth: 0, dPolar: 0 };
    setGyroStatus('Gyroscope camera tilt active (drag or tap Gyro Off anytime)');
    setGyroEnabled(true);
  };

  const applyCameraPreset = (preset: CameraPreset, side: BuildingSide = 'front') => {
    setCameraPreset(preset);
    if (insideMode) setInsideMode(false);
    const handles = sceneHandlesRef.current;
    if (!handles) return;
    const { pos, target } = computePresetTargets(preset, side);
    handles.focusCamera(pos, target);
  };

  return (
    <div className="relative w-full h-[540px] sm:h-[580px] rounded-md border border-slate-300/80 bg-[#ebe2ce] overflow-hidden select-none">
      {/* Dedicated WebGL Mount Container (isolated from React HUD overlays) */}
      <div ref={mountRef} className="w-full h-full" />

      {webglError && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/90 p-6 text-center text-white">
          <div className="max-w-sm space-y-2">
            <div className="text-sm font-bold">3D Campus View Unavailable</div>
            <p className="text-xs text-slate-300">{webglError}</p>
          </div>
        </div>
      )}

      {!insideMode && (
        <div className="pointer-events-none absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="rounded-lg border border-amber-400/35 bg-[#0b1f44]/85 px-2.5 py-1 text-[11px] text-amber-100 backdrop-blur-sm">
            AIET Shobhavana Campus 3D Preview · 13.04025° N, 74.967838° E
          </div>
          <div className="rounded-lg border border-white/15 bg-[#0b1f44]/85 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-sm">
            Tap a block to inspect · Switch to 2D Satellite for aerial imagery
          </div>
        </div>
      )}

      {/* Interior-only floor & room readout */}
      {insideMode && (
        <div className="pointer-events-none absolute top-3 left-3 z-10 max-w-[82%] sm:max-w-md space-y-1.5">
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-lg border border-slate-700/70 bg-[#0f172a]/90 px-3 py-1.5 text-white shadow-sm text-xs font-bold">
            <Building2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              {selectedBuilding.name} · {activeFloor.name}
            </span>
          </div>

          {selectedRoom && (
            <div className="pointer-events-auto rounded-lg border border-amber-400/60 bg-[#0f172a]/95 px-3 py-2 text-white shadow-md space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-300">{selectedRoom.label}</span>
                <button
                  type="button"
                  onClick={() => setSelectedRoom(null)}
                  className="text-[10px] font-bold text-slate-300 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="text-[11px] text-slate-200 leading-snug">{selectedRoom.description}</div>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock (Zero Viewport Center Occlusion) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(940px,96%)] flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((p) => !p)}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-t-lg border border-b-0 border-slate-700 bg-[#0f172a]/95 text-[11px] font-bold text-slate-200 hover:text-white cursor-pointer"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" /> Show 3D Controls
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" /> Hide Controls
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="w-full rounded-xl border border-slate-700/80 bg-[#0f172a]/95 px-3 py-2.5 text-white shadow-lg space-y-2">
            {/* Row 1: Camera / Floor Controls + Action Buttons */}
            {!insideMode ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'aerial', label: 'Aerial' },
                      { id: 'top', label: 'Top' },
                      { id: 'street', label: 'Street' },
                      { id: 'building', label: 'Building' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyCameraPreset(preset.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                        cameraPreset === preset.id
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}

                  {cameraPreset === 'building' && (
                    <div className="inline-flex items-center gap-0.5 ml-1 pl-1.5 border-l border-slate-700">
                      {(['front', 'right', 'back', 'left'] as const).map((side) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() => applyCameraPreset('building', side)}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-slate-200 capitalize cursor-pointer"
                        >
                          {side}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowLabels((p) => !p)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                      showLabels
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                    title="Toggle 3D floating building labels"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    {showLabels ? 'Labels: ON' : 'Labels'}
                  </button>

                  {onToggleAccessibilityView && (
                    <button
                      type="button"
                      onClick={() => onToggleAccessibilityView(!accessibilityView)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                        accessibilityView
                          ? 'bg-[#0d9488] text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Accessibility className="w-3.5 h-3.5" />
                      {accessibilityView ? 'Accessible: ON' : 'Accessible'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleGyro}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                      gyroEnabled
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    {gyroEnabled ? 'Gyro: ON' : 'Gyroscope'}
                  </button>

                  <button
                    type="button"
                    onClick={() => applyCameraPreset('aerial')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 text-slate-300 hover:text-white text-[11px] font-bold cursor-pointer"
                    title="Reset 3D camera"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>
              </div>
            ) : (
              /* Interior Building Explorer Controls */
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300 mr-1">
                    <Layers className="w-3.5 h-3.5" />
                    Floors:
                  </span>
                  {interiorPlan.floors.map((fl) => (
                    <button
                      key={fl.floorIndex}
                      type="button"
                      onClick={() => {
                        setSelectedFloorIdx(fl.floorIndex);
                        setSelectedRoom(null);
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                        activeFloor.floorIndex === fl.floorIndex
                          ? 'bg-[#d97706] text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {fl.shortName}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setInsideMode(false);
                    setSelectedRoom(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#2563eb] text-white text-[11px] font-bold hover:brightness-110 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Exit to Campus 3D
                </button>
              </div>
            )}

            {/* Row 2: Selected Building Info + Explore Inside Building CTA OR Room Quick Picker */}
            {!insideMode ? (
              <div className="pt-1.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <span className="text-white">{selectedBuilding.name}</span>
                    <span className="text-[11px] font-mono text-amber-300">
                      ({selectedBuilding.code})
                    </span>
                    {routeMetrics.distanceMeters > 0 && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-teal-300 tabular-nums">
                        <Navigation className="w-3 h-3" />
                        {routeMetrics.distanceMeters} m ·{' '}
                        {formatEtaMinutesShort(routeMetrics.etaSeconds)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    {selectedBuilding.summary}
                    {gyroStatus ? ` · ${gyroStatus}` : ' · Drag to rotate 360°, scroll/pinch to zoom, WASD/Arrows to pan'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setInsideMode(true);
                    setSelectedFloorIdx(0);
                    setSelectedRoom(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d9488] hover:bg-[#0f766e] text-white text-xs font-bold cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <DoorOpen className="w-3.5 h-3.5" />
                  Explore Inside Building
                </button>
              </div>
            ) : (
              <div className="pt-1.5 border-t border-slate-800 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>
                    <strong className="text-white">{activeFloor.name}</strong> · {activeFloor.hodOrLead} · Tap a 3D room or select below:
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400">
                    <Compass className="w-3 h-3" />
                    {selectedBuilding.hasElevator ? 'Elevator + Stairs' : 'Stairs Only (No Lift)'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                  {activeFloor.spaces.map((sp) => {
                    const active = selectedRoom?.id === sp.id;
                    const cat = SPACE_CATEGORY_COLORS[sp.category];
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setSelectedRoom(sp)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-amber-500 text-slate-950 border-amber-300'
                            : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        <span
                          className="inline-block w-2 h-2 rounded-[2px] mr-1.5"
                          style={{ backgroundColor: cat.hex }}
                        />
                        {sp.shortCode}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
