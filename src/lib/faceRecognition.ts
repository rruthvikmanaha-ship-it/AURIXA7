import type { AttendancePolicySettings, FaceProfile } from '../types/campus';

export interface FaceDetectionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  method: 'mediapipe' | 'native' | 'roi';
}

export interface LiveFaceSample {
  box: FaceDetectionBox;
  descriptor: number[];
  livenessPatch: number[];
  eyeBandEnergy: number;
  brightness: number;
  sharpness: number;
  thumbnailDataUrl: string;
}

export interface LivenessResult {
  passed: boolean;
  progressPct: number;
  reason: string;
  motionScore: number;
  blinkSignal: number;
}

export interface FaceMatchResult {
  profile: FaceProfile;
  similarity: number;
}

type NativeFaceDetectorInstance = {
  detect: (
    image: CanvasImageSource
  ) => Promise<Array<{ boundingBox: { x: number; y: number; width: number; height: number } }>>;
};

let nativeDetectorCache: NativeFaceDetectorInstance | null | undefined;
let mpLandmarkerPromise: Promise<unknown> | null = null;

function getNativeDetector(): NativeFaceDetectorInstance | null {
  if (nativeDetectorCache !== undefined) return nativeDetectorCache;
  try {
    const win = window as unknown as {
      FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetectorInstance;
    };
    if (typeof win.FaceDetector === 'function') {
      nativeDetectorCache = new win.FaceDetector({ fastMode: true, maxDetectedFaces: 3 });
      return nativeDetectorCache;
    }
  } catch {
    // Not supported in this browser
  }
  nativeDetectorCache = null;
  return null;
}

async function getMediaPipeLandmarker(): Promise<{
  detect: (canvas: HTMLCanvasElement) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
} | null> {
  if (mpLandmarkerPromise) {
    return (await mpLandmarkerPromise) as {
      detect: (canvas: HTMLCanvasElement) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
    } | null;
  }
  mpLandmarkerPromise = (async () => {
    try {
      const mp = await import('@mediapipe/tasks-vision');
      const wasmFileset = await Promise.race([
        mp.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm'
        ),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500)),
      ]);
      const landmarker = await Promise.race([
        mp.FaceLandmarker.createFromOptions(wasmFileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          },
          runningMode: 'IMAGE',
          numFaces: 2,
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
      ]);
      return landmarker;
    } catch {
      return null;
    }
  })();
  return (await mpLandmarkerPromise) as {
    detect: (canvas: HTMLCanvasElement) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
  } | null;
}

async function detectFaceBoxOnCanvas(canvas: HTMLCanvasElement): Promise<FaceDetectionBox> {
  const w = canvas.width;
  const h = canvas.height;

  // 1. Try Chromium Native FaceDetector (zero network latency)
  const nativeDet = getNativeDetector();
  if (nativeDet) {
    try {
      const faces = await nativeDet.detect(canvas);
      if (faces && faces.length > 0) {
        const sorted = [...faces].sort(
          (a, b) => b.boundingBox.width * b.boundingBox.height - a.boundingBox.width * a.boundingBox.height
        );
        const bb = sorted[0].boundingBox;
        if (bb.width > 24 && bb.height > 24) {
          return {
            x: Math.max(0, Math.round(bb.x)),
            y: Math.max(0, Math.round(bb.y)),
            width: Math.min(w - Math.max(0, Math.round(bb.x)), Math.round(bb.width)),
            height: Math.min(h - Math.max(0, Math.round(bb.y)), Math.round(bb.height)),
            method: 'native',
          };
        }
      }
    } catch {
      // Fall through to MediaPipe / ROI
    }
  }

  // 2. Try MediaPipe FaceLandmarker if model & WASM are reachable
  try {
    const mpLandmarker = await getMediaPipeLandmarker();
    if (mpLandmarker) {
      const result = mpLandmarker.detect(canvas);
      const landmarks = result.faceLandmarks?.[0];
      if (landmarks && landmarks.length > 10) {
        let minX = 1;
        let minY = 1;
        let maxX = 0;
        let maxY = 0;
        for (const pt of landmarks) {
          if (pt.x < minX) minX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y > maxY) maxY = pt.y;
        }
        const padX = (maxX - minX) * 0.1;
        const padY = (maxY - minY) * 0.12;
        const x = Math.max(0, Math.round((minX - padX) * w));
        const y = Math.max(0, Math.round((minY - padY) * h));
        const maxPxX = Math.min(w, Math.round((maxX + padX) * w));
        const maxPxY = Math.min(h, Math.round((maxY + padY) * h));
        return {
          x,
          y,
          width: Math.max(32, maxPxX - x),
          height: Math.max(32, maxPxY - y),
          method: 'mediapipe',
        };
      }
    }
  } catch {
    // Fall through to deterministic skin-ROI locator
  }

  // 3. Offline deterministic facial-proportion ROI locator (skin-tone weighted centroid + guide box)
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    const img = ctx.getImageData(0, 0, w, h).data;
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let py = Math.round(h * 0.12); py < Math.round(h * 0.85); py += 4) {
      for (let px = Math.round(w * 0.2); px < Math.round(w * 0.8); px += 4) {
        const idx = (py * w + px) * 4;
        const r = img[idx];
        const g = img[idx + 1];
        const b = img[idx + 2];
        // Broad lighting-invariant skin-chrominance test
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (r > 50 && g > 30 && b > 20 && cb >= 75 && cb <= 132 && cr >= 131 && cr <= 178) {
          sumX += px;
          sumY += py;
          count += 1;
        }
      }
    }
    const boxSize = Math.round(Math.min(w, h) * 0.52);
    if (count > 25) {
      const cx = sumX / count;
      const cy = sumY / count;
      const x = Math.max(0, Math.min(w - boxSize, Math.round(cx - boxSize / 2)));
      const y = Math.max(0, Math.min(h - boxSize, Math.round(cy - boxSize / 2)));
      return { x, y, width: boxSize, height: boxSize, method: 'roi' };
    }
  }

  const size = Math.round(Math.min(w, h) * 0.52);
  return {
    x: Math.round((w - size) / 2),
    y: Math.round((h - size) / 2),
    width: size,
    height: size,
    method: 'roi',
  };
}

function l2Normalize(vec: number[]): number[] {
  let norm = 0;
  for (let i = 0; i < vec.length; i += 1) {
    norm += vec[i] * vec[i];
  }
  const denom = Math.sqrt(norm) || 1;
  return vec.map((v) => Number((v / denom).toFixed(5)));
}

function extractDescriptorFromCrop(sourceCanvas: HTMLCanvasElement, box: FaceDetectionBox): {
  descriptor: number[];
  livenessPatch: number[];
  eyeBandEnergy: number;
  brightness: number;
  sharpness: number;
  thumbnailDataUrl: string;
} {
  // Normalize aligned ROI to 32x32 grayscale + oriented spatial gradient features -> 128-dim descriptor
  const patchCanvas = document.createElement('canvas');
  patchCanvas.width = 32;
  patchCanvas.height = 32;
  const pCtx = patchCanvas.getContext('2d', { willReadFrequently: true });
  if (!pCtx) {
    return {
      descriptor: new Array(128).fill(0),
      livenessPatch: new Array(64).fill(0),
      eyeBandEnergy: 0,
      brightness: 0,
      sharpness: 0,
      thumbnailDataUrl: '',
    };
  }

  pCtx.drawImage(
    sourceCanvas,
    box.x,
    box.y,
    Math.max(16, box.width),
    Math.max(16, box.height),
    0,
    0,
    32,
    32
  );
  const data = pCtx.getImageData(0, 0, 32, 32).data;

  const gray = new Float32Array(32 * 32);
  let mean = 0;
  for (let i = 0; i < 32 * 32; i += 1) {
    const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    gray[i] = lum;
    mean += lum;
  }
  mean /= gray.length;

  let stdSum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    const diff = gray[i] - mean;
    stdSum += diff * diff;
  }
  const std = Math.sqrt(stdSum / gray.length) || 1;

  // Z-normalized intensity map
  const zGray = new Float32Array(gray.length);
  for (let i = 0; i < gray.length; i += 1) {
    zGray[i] = (gray[i] - mean) / std;
  }

  // 8x8 block average Z-intensities (64 dims) + 8x8 edge-gradient magnitudes (64 dims) = 128 dims
  const features: number[] = [];
  for (let by = 0; by < 8; by += 1) {
    for (let bx = 0; bx < 8; bx += 1) {
      let acc = 0;
      for (let dy = 0; dy < 4; dy += 1) {
        for (let dx = 0; dx < 4; dx += 1) {
          acc += zGray[(by * 4 + dy) * 32 + (bx * 4 + dx)];
        }
      }
      features.push(acc / 16);
    }
  }

  let edgeEnergyTotal = 0;
  let eyeBandEnergy = 0;
  for (let by = 0; by < 8; by += 1) {
    for (let bx = 0; bx < 8; bx += 1) {
      let gradAcc = 0;
      for (let dy = 0; dy < 4; dy += 1) {
        const y = Math.min(30, Math.max(1, by * 4 + dy));
        for (let dx = 0; dx < 4; dx += 1) {
          const x = Math.min(30, Math.max(1, bx * 4 + dx));
          const gx = zGray[y * 32 + (x + 1)] - zGray[y * 32 + (x - 1)];
          const gy = zGray[(y + 1) * 32 + x] - zGray[(y - 1) * 32 + x];
          const g = Math.sqrt(gx * gx + gy * gy);
          gradAcc += g;
          edgeEnergyTotal += g;
          if (y >= 8 && y <= 16) {
            eyeBandEnergy += Math.abs(gy);
          }
        }
      }
      features.push(gradAcc / 16);
    }
  }

  // 8x8 downsampled raw luminance patch for liveness frame-delta checking
  const livenessPatch: number[] = [];
  for (let by = 0; by < 8; by += 1) {
    for (let bx = 0; bx < 8; bx += 1) {
      let lumAcc = 0;
      for (let dy = 0; dy < 4; dy += 1) {
        for (let dx = 0; dx < 4; dx += 1) {
          lumAcc += gray[(by * 4 + dy) * 32 + (bx * 4 + dx)];
        }
      }
      livenessPatch.push(lumAcc / 16);
    }
  }

  // Compact JPEG thumbnail <= 128x128 (< 25 KB) for roster avatar preview
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 128;
  thumbCanvas.height = 128;
  const tCtx = thumbCanvas.getContext('2d');
  let thumbnailDataUrl = '';
  if (tCtx) {
    tCtx.drawImage(
      sourceCanvas,
      box.x,
      box.y,
      Math.max(16, box.width),
      Math.max(16, box.height),
      0,
      0,
      128,
      128
    );
    thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
  }

  return {
    descriptor: l2Normalize(features),
    livenessPatch,
    eyeBandEnergy: eyeBandEnergy / (9 * 30),
    brightness: mean,
    sharpness: edgeEnergyTotal / (32 * 32),
    thumbnailDataUrl,
  };
}

export async function captureLiveFaceSample(videoEl: HTMLVideoElement): Promise<LiveFaceSample | null> {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return null;
  }
  const targetW = 360;
  const targetH = Math.round((videoEl.videoHeight / videoEl.videoWidth) * targetW) || 270;
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(videoEl, 0, 0, targetW, targetH);

  const box = await detectFaceBoxOnCanvas(canvas);
  const extracted = extractDescriptorFromCrop(canvas, box);
  return {
    box,
    ...extracted,
  };
}

export async function extractDescriptorFromImageFile(file: File): Promise<LiveFaceSample | null> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read uploaded photo.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image format.'));
    image.src = dataUrl;
  });

  const targetW = Math.min(480, img.naturalWidth || 400);
  const targetH = Math.round(((img.naturalHeight || 360) / (img.naturalWidth || 400)) * targetW) || 360;
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const box = await detectFaceBoxOnCanvas(canvas);
  const extracted = extractDescriptorFromCrop(canvas, box);
  return {
    box,
    ...extracted,
  };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!denom) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

export function averageDescriptors(descriptors: number[][]): number[] {
  if (descriptors.length === 0) return [];
  const dim = descriptors[0].length;
  const sum = new Array<number>(dim).fill(0);
  for (const d of descriptors) {
    for (let i = 0; i < dim; i += 1) {
      sum[i] += d[i] || 0;
    }
  }
  const avg = sum.map((v) => v / descriptors.length);
  return l2Normalize(avg);
}

export function findBestFaceMatch(
  probeDescriptor: number[],
  profiles: FaceProfile[],
  threshold = 0.86
): FaceMatchResult | null {
  let best: FaceMatchResult | null = null;
  for (const profile of profiles) {
    if (!Array.isArray(profile.descriptor) || profile.descriptor.length === 0) continue;
    const sim = cosineSimilarity(probeDescriptor, profile.descriptor);
    if (sim >= threshold && (!best || sim > best.similarity)) {
      best = { profile, similarity: sim };
    }
  }
  return best;
}

/**
 * Interactive anti-spoofing liveness check over sequential live frames.
 * Blocks static held photographs (zero pixel/blink delta across frames) and dark/occluded feeds,
 * while confirming genuine micro-motion or natural eye-blink transitions within 4–8 frames.
 */
export function evaluateLivenessMotion(samples: LiveFaceSample[]): LivenessResult {
  if (samples.length < 4) {
    return {
      passed: false,
      progressPct: Math.round((samples.length / 4) * 55),
      reason: 'Hold steady & blink naturally or move slightly...',
      motionScore: 0,
      blinkSignal: 0,
    };
  }

  const latest = samples[samples.length - 1];
  if (latest.brightness < 26) {
    return {
      passed: false,
      progressPct: 30,
      reason: 'Lighting is too dark. Move to a well-lit area.',
      motionScore: 0,
      blinkSignal: 0,
    };
  }
  if (latest.sharpness < 0.08) {
    return {
      passed: false,
      progressPct: 35,
      reason: 'Center your face clearly inside the green frame.',
      motionScore: 0,
      blinkSignal: 0,
    };
  }

  let maxMotion = 0;
  let eyeMin = Number.POSITIVE_INFINITY;
  let eyeMax = 0;

  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];
    let diffSum = 0;
    const patchLen = Math.min(prev.livenessPatch.length, curr.livenessPatch.length);
    for (let k = 0; k < patchLen; k += 1) {
      diffSum += Math.abs(curr.livenessPatch[k] - prev.livenessPatch[k]);
    }
    const avgFrameDelta = patchLen > 0 ? diffSum / patchLen : 0;
    const boxShift =
      Math.abs(curr.box.x - prev.box.x) + Math.abs(curr.box.y - prev.box.y);
    const combined = avgFrameDelta + boxShift * 0.25;
    if (combined > maxMotion) maxMotion = combined;

    eyeMin = Math.min(eyeMin, curr.eyeBandEnergy, prev.eyeBandEnergy);
    eyeMax = Math.max(eyeMax, curr.eyeBandEnergy, prev.eyeBandEnergy);
  }

  const blinkSignal = Math.max(0, eyeMax - eyeMin);

  // Genuine live camera micro-motion + natural blink/head transition falls above 1.15 avg delta;
  // huge abrupt swings (> 52) indicate camera covering/replacement.
  const hasRealMotion = maxMotion >= 1.15 && maxMotion <= 52;
  const hasBlinkOrExpression = blinkSignal >= 0.035;

  if (hasRealMotion || hasBlinkOrExpression) {
    return {
      passed: true,
      progressPct: 100,
      reason: 'Live facial biometric motion verified.',
      motionScore: Number(maxMotion.toFixed(2)),
      blinkSignal: Number(blinkSignal.toFixed(3)),
    };
  }

  return {
    passed: false,
    progressPct: 75,
    reason: 'Static image detected — please blink or tilt your head slightly.',
    motionScore: Number(maxMotion.toFixed(2)),
    blinkSignal: Number(blinkSignal.toFixed(3)),
  };
}

/**
 * Shared attendance percentage calculation honoring Campus Policy Settings.
 * Prevents double-deduction by subtracting `absentCount * deductionPerAbsentPct`
 * directly from standard percentage when `mode === 'deduction'`.
 */
export function computePolicyAttendancePct(
  presentCount: number,
  absentCount: number,
  policy?: AttendancePolicySettings | null
): number {
  const conducted = Math.max(0, presentCount + absentCount);
  if (conducted === 0) return 0;
  const standardPct = (presentCount / conducted) * 100;
  if (!policy || policy.mode !== 'deduction') {
    return Math.round(standardPct * 10) / 10;
  }
  const deduction = Math.max(0, Number(policy.deductionPerAbsentPct) || 0) * Math.max(0, absentCount);
  const adjusted = Math.max(0, Math.min(100, standardPct - deduction));
  return Math.round(adjusted * 10) / 10;
}
