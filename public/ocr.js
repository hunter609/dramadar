// In-browser OCR with Tesseract.js (Apache-2.0), loaded lazily from jsDelivr.
// Images and videos never leave the user's device.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const OCR_LANGS = 'eng+fra';
let workerPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('ocr_failed'));
    document.head.append(s);
  });
}

async function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      await loadScript(TESSERACT_URL);
      return window.Tesseract.createWorker(OCR_LANGS, 1, {
        logger: (m) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') onProgressRef.fn?.(m.progress);
        },
      });
    })().catch((err) => {
      workerPromise = null; // allow retry after a network failure
      throw err;
    });
  }
  onProgressRef.fn = onProgress;
  return workerPromise;
}
const onProgressRef = { fn: null };

/** Upscale small images and boost contrast: big win for subtitles on phone screenshots. */
function prepareCanvas(source, width, height) {
  const scale = Math.min(2.5, Math.max(1, 1600 / Math.max(width, height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.filter = 'grayscale(1) contrast(1.35)';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function recognizeCanvas(canvas, onProgress) {
  const worker = await getWorker(onProgress);
  const { data } = await worker.recognize(canvas);
  // Keep only lines Tesseract is reasonably sure about.
  const lines = (data.lines ?? [])
    .filter((l) => l.confidence >= 55)
    .map((l) => l.text.trim())
    .filter(Boolean);
  return lines.length ? lines.join('\n') : data.text ?? '';
}

export async function ocrImage(file, onProgress) {
  const bitmap = await createImageBitmap(file);
  try {
    return await recognizeCanvas(prepareCanvas(bitmap, bitmap.width, bitmap.height), onProgress);
  } finally {
    bitmap.close?.();
  }
}

/** Grab `count` frames spread across the video, plus a preview data URL of the middle frame. */
export async function videoFrames(file, count = 4) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await once(video, 'loadeddata', 15000);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const frames = [];
    for (let i = 0; i < count; i++) {
      const time = duration ? (duration * (i + 0.5)) / count : 0;
      video.currentTime = Math.min(time, Math.max(0, duration - 0.1));
      await once(video, 'seeked', 8000).catch(() => {});
      frames.push(prepareCanvas(video, video.videoWidth, video.videoHeight));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  }
}

export async function ocrVideo(file, onProgress) {
  const frames = await videoFrames(file);
  const texts = [];
  for (let i = 0; i < frames.length; i++) {
    texts.push(await recognizeCanvas(frames[i], (p) => onProgress?.((i + p) / frames.length)));
  }
  return { text: texts.join('\n'), preview: frames[Math.floor(frames.length / 2)]?.toDataURL('image/jpeg', 0.7) };
}

function once(target, event, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      target.removeEventListener(event, onEvent);
      reject(new Error(`timeout:${event}`));
    }, timeoutMs);
    function onEvent() {
      clearTimeout(timer);
      resolve();
    }
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener('error', () => { clearTimeout(timer); reject(new Error('unsupported_file')); }, { once: true });
  });
}
