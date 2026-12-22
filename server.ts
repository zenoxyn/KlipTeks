import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { generateAss, recalculateAllWords } from './src/utils/captions.ts';
import type {
  CaptionSegment,
  CaptionStyleConfig,
  HookTitleConfig,
  SpeakerProfile,
  TrimRange,
} from './src/types/caption.ts';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DEFAULT_ASSETS_DIR = path.resolve(ROOT_DIR, 'public/assets/aistudio');
const DEFAULT_CLIP_NAME = 'Untitled_clip_a7697fd4_326d2a08.mp4';
const UPLOADS_DIR = path.resolve(ROOT_DIR, '.uploads');
const WORK_DIR = path.join(os.tmpdir(), 'klipteks-work');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

// Shared server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for gemini-3.5-transcribe
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

function resolveSafeVideoPath(filename: string, isDefaultClip: boolean): string | null {
  if (!filename || typeof filename !== 'string') return null;
  const base = path.basename(filename);
  if (!SAFE_FILENAME_RE.test(base) || base !== filename) return null;

  const baseDir = isDefaultClip ? DEFAULT_ASSETS_DIR : UPLOADS_DIR;
  const resolved = path.resolve(baseDir, base);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

async function probeVideo(filePath: string): Promise<{
  duration: number;
  width: number;
  height: number;
}> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const data = JSON.parse(stdout);
  const videoStream = (data.streams || []).find(
    (s: { codec_type?: string }) => s.codec_type === 'video',
  );
  const duration = Number(data.format?.duration || videoStream?.duration || 0);
  const width = Number(videoStream?.width || 1080);
  const height = Number(videoStream?.height || 1920);
  return { duration, width, height };
}

function getGeminiErrorMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|API key not valid/i.test(msg)) {
    return {
      status: 400,
      message: 'API key Gemini belum valid. Silakan periksa konfigurasi di panel Settings > Secrets.',
    };
  }
  if (/PERMISSION_DENIED|403/i.test(msg)) {
    return {
      status: 403,
      message: 'Akses ke Gemini API ditolak. Periksa API key di panel Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return {
      status: 429,
      message: 'Kuota Gemini API sedang penuh atau habis. Coba lagi sebentar lagi.',
    };
  }
  return {
    status: 500,
    message: `Gagal memproses transkripsi: ${msg.slice(0, 220)}`,
  };
}

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
    const safeExt = ['.mp4', '.mov', '.webm', '.m4v', '.mkv'].includes(ext) ? ext : '.mp4';
    cb(null, `clip-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 250 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Format file harus berupa video (MP4, MOV, atau WebM).'));
    }
  },
});

const app = express();
app.use(express.json({ limit: '6mb' }));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const STREAM_CHUNK_CAP_BYTES = 16 * 1024 * 1024;
const UPLOAD_SESSION_TTL_MS = 15 * 60 * 1000;

function safeUnlink(filePath: string) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

const VIDEO_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
};

interface UploadSession {
  id: string;
  originalName: string;
  finalFilename: string;
  partPath: string;
  finalPath: string;
  totalSize: number;
  totalChunks: number;
  chunkSize: number;
  receivedChunks: Set<number>;
  timer?: NodeJS.Timeout;
}

const uploadSessions = new Map<string, UploadSession>();

function scheduleUploadCleanup(session: UploadSession) {
  if (session.timer) clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    safeUnlink(session.partPath);
    uploadSessions.delete(session.id);
  }, UPLOAD_SESSION_TTL_MS);
  session.timer.unref?.();
}

function getSafeVideoExt(originalName: string): string {
  const ext = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '');
  return VIDEO_MIME_BY_EXT[ext] ? ext : '.mp4';
}

// Serve uploaded videos safely with Range support capped at 16 MiB per response
app.get('/api/uploads/:filename', (req, res) => {
  const filePath = resolveSafeVideoPath(req.params.filename, false);
  if (!filePath) {
    res.status(404).json({ error: 'File video tidak ditemukan.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = VIDEO_MIME_BY_EXT[ext] || 'video/mp4';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const requestedEnd = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(requestedEnd) ||
      start < 0 ||
      start > requestedEnd ||
      start >= totalSize
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const end = Math.min(requestedEnd, start + STREAM_CHUNK_CAP_BYTES - 1);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  if (totalSize > STREAM_CHUNK_CAP_BYTES) {
    const end = STREAM_CHUNK_CAP_BYTES - 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes 0-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end + 1));
    fs.createReadStream(filePath, { start: 0, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(filePath).pipe(res);
});

let defaultClipInfoCache: { duration: number; width: number; height: number } | null = null;

app.get('/api/default-video-info', async (_req, res) => {
  try {
    const filePath = resolveSafeVideoPath(DEFAULT_CLIP_NAME, true);
    if (!filePath) {
      res.status(404).json({ error: 'Video bawaan tidak ditemukan.' });
      return;
    }
    if (!defaultClipInfoCache) {
      defaultClipInfoCache = await probeVideo(filePath);
    }
    res.json({
      filename: DEFAULT_CLIP_NAME,
      videoUrl: `/assets/aistudio/${DEFAULT_CLIP_NAME}`,
      ...defaultClipInfoCache,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membaca metadata video.' });
  }
});

app.post('/api/upload/init', (req, res) => {
  const { originalName, totalSize, totalChunks } = req.body as {
    originalName?: string;
    totalSize?: number;
    totalChunks?: number;
  };
  const safeName = typeof originalName === 'string' && originalName.trim() ? originalName.trim() : 'video.mp4';
  const size = Number(totalSize);
  const chunks = Number(totalChunks);

  if (!Number.isFinite(size) || size <= 0) {
    res.status(400).json({ error: 'Ukuran file video tidak valid.' });
    return;
  }
  if (size > MAX_UPLOAD_BYTES) {
    res.status(413).json({ error: 'Ukuran video terlalu besar (maksimal 250 MB).' });
    return;
  }
  if (!Number.isInteger(chunks) || chunks < 1 || chunks > 64) {
    res.status(400).json({ error: 'Jumlah potongan unggahan tidak valid.' });
    return;
  }

  const ext = getSafeVideoExt(safeName);
  const id = crypto.randomUUID();
  const finalFilename = `clip-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const partPath = path.join(UPLOADS_DIR, `${finalFilename}.part`);
  const finalPath = path.join(UPLOADS_DIR, finalFilename);

  const session: UploadSession = {
    id,
    originalName: safeName,
    finalFilename,
    partPath,
    finalPath,
    totalSize: size,
    totalChunks: chunks,
    chunkSize: UPLOAD_CHUNK_BYTES,
    receivedChunks: new Set<number>(),
  };
  uploadSessions.set(id, session);
  scheduleUploadCleanup(session);

  res.json({
    uploadId: id,
    chunkSize: UPLOAD_CHUNK_BYTES,
  });
});

app.post(
  '/api/upload/chunk/:uploadId/:chunkIndex',
  express.raw({ type: 'application/octet-stream', limit: '16mb' }),
  (req, res) => {
    const { uploadId, chunkIndex } = req.params;
    if (!UUID_RE.test(uploadId)) {
      res.status(400).json({ error: 'ID sesi unggah tidak valid.' });
      return;
    }
    const session = uploadSessions.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Sesi unggah tidak ditemukan atau sudah kedaluwarsa.' });
      return;
    }
    const idx = Number(chunkIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= session.totalChunks) {
      res.status(400).json({ error: 'Indeks potongan video tidak valid.' });
      return;
    }
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: 'Data potongan video kosong.' });
      return;
    }

    try {
      const offset = idx * session.chunkSize;
      if (offset + body.length > session.totalSize + 1024) {
        res.status(413).json({ error: 'Potongan video melebihi ukuran file yang dilaporkan.' });
        return;
      }
      const fd = fs.openSync(session.partPath, fs.existsSync(session.partPath) ? 'r+' : 'w+');
      try {
        fs.writeSync(fd, body, 0, body.length, offset);
      } finally {
        fs.closeSync(fd);
      }
      session.receivedChunks.add(idx);
      scheduleUploadCleanup(session);
      res.json({
        received: session.receivedChunks.size,
        totalChunks: session.totalChunks,
      });
    } catch (err) {
      safeUnlink(session.partPath);
      uploadSessions.delete(session.id);
      if (session.timer) clearTimeout(session.timer);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan potongan video.',
      });
    }
  },
);

app.post('/api/upload/complete/:uploadId', async (req, res) => {
  const { uploadId } = req.params;
  if (!UUID_RE.test(uploadId)) {
    res.status(400).json({ error: 'ID sesi unggah tidak valid.' });
    return;
  }
  const session = uploadSessions.get(uploadId);
  if (!session) {
    res.status(404).json({ error: 'Sesi unggah tidak ditemukan atau sudah kedaluwarsa.' });
    return;
  }
  if (session.receivedChunks.size !== session.totalChunks) {
    res.status(400).json({
      error: `Unggahan belum lengkap (${session.receivedChunks.size}/${session.totalChunks} bagian).`,
    });
    return;
  }

  try {
    if (session.timer) clearTimeout(session.timer);
    fs.renameSync(session.partPath, session.finalPath);
    uploadSessions.delete(session.id);

    const info = await probeVideo(session.finalPath);
    res.json({
      filename: session.finalFilename,
      originalName: session.originalName,
      videoUrl: `/api/uploads/${session.finalFilename}`,
      duration: info.duration,
      width: info.width,
      height: info.height,
    });
  } catch (err) {
    safeUnlink(session.partPath);
    safeUnlink(session.finalPath);
    uploadSessions.delete(session.id);
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal membaca file video yang diunggah.',
    });
  }
});

app.post('/api/upload', upload.single('video'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Tidak ada file video yang diunggah.' });
      return;
    }
    const info = await probeVideo(req.file.path);
    res.json({
      filename: req.file.filename,
      originalName: req.file.originalname,
      videoUrl: `/api/uploads/${req.file.filename}`,
      duration: info.duration,
      width: info.width,
      height: info.height,
    });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal membaca file video yang diunggah.',
    });
  }
});

app.post('/api/transcribe', async (req, res) => {
  const { filename, isDefaultClip } = req.body as {
    filename?: string;
    isDefaultClip?: boolean;
  };
  const videoPath = resolveSafeVideoPath(String(filename || ''), Boolean(isDefaultClip));
  if (!videoPath) {
    res.status(404).json({ error: 'File video tidak ditemukan di server.' });
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY belum tersedia di server. Silakan atur di panel Settings > Secrets.',
    });
    return;
  }

  const jobId = crypto.randomUUID();
  const audioPath = path.join(WORK_DIR, `${jobId}.mp3`);

  try {
    const info = await probeVideo(videoPath);

    // Extract lightweight mono 16kHz MP3 for Gemini transcription
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      videoPath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '32k',
      audioPath,
    ]);

    const audioBase64 = fs.readFileSync(audioPath).toString('base64');

    // Step 1: Accurate speech transcription using gemini-3.5-transcribe
    const transcribeRes = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: 'audio/mp3',
        },
        {
          type: 'text',
          text: 'Transcribe this audio verbatim in its original spoken language (Indonesian, Javanese, English, or mixed). Keep slang and regional words accurate.',
        },
      ],
      store: false,
    });

    const rawTranscript = (transcribeRes.output_text || '').trim();
    if (!rawTranscript) {
      res.status(422).json({ error: 'Tidak ada suara ucapan yang terdeteksi di video ini.' });
      return;
    }

    // Step 2: Segment timing + speaker diarization + emphasis words + viral hook via gemini-helium
    const structuredRes = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: 'audio/mp3',
        },
        {
          type: 'text',
          text: `Audio duration is ${info.duration.toFixed(2)} seconds.
Reference verbatim transcript:
"""
${rawTranscript}
"""

Break this into crisp short subtitle segments optimized for vertical Instagram Reels / TikTok (1.5 to 4.5 seconds per segment, around 4 to 11 words per segment).
Rules:
- Match exact start and end timestamps in seconds within [0, ${info.duration.toFixed(2)}].
- Never overlap segments; keep chronological order.
- Identify distinct speakers (spk-1, spk-2, etc.) with short Indonesian labels like "Host", "Pembicara 1", "Pembicara 2".
- For each segment, list 1-2 punchy emphasisWords (exact words from text to highlight).
- Also write a catchy short Indonesian hook title (max 7 words) and subtext (max 6 words) suitable for the top banner of a Reels clip.`,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            hookTitle: { type: 'string' },
            hookSubtext: { type: 'string' },
            speakers: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                },
                required: ['id', 'name'],
              },
            },
            segments: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  start: { type: 'number' },
                  end: { type: 'number' },
                  speakerId: { type: 'string' },
                  text: { type: 'string' },
                  emphasisWords: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: ['start', 'end', 'speakerId', 'text'],
              },
            },
          },
          required: ['hookTitle', 'hookSubtext', 'speakers', 'segments'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(structuredRes.output_text || '{}') as {
      hookTitle?: string;
      hookSubtext?: string;
      speakers?: Array<{ id: string; name: string }>;
      segments?: Array<{
        start: number;
        end: number;
        speakerId: string;
        text: string;
        emphasisWords?: string[];
      }>;
    };

    const palette = ['#FACC15', '#38BDF8', '#34D399', '#FB923C', '#F472B6'];
    const speakers: SpeakerProfile[] = (parsed.speakers?.length
      ? parsed.speakers
      : [{ id: 'spk-1', name: 'Pembicara' }]
    ).map((sp, i) => ({
      id: sp.id || `spk-${i + 1}`,
      name: sp.name || `Pembicara ${i + 1}`,
      color: palette[i % palette.length],
    }));

    const speakerIds = new Set(speakers.map((s) => s.id));
    const segments: CaptionSegment[] = recalculateAllWords(
      (parsed.segments || [])
        .filter((s) => s.text && s.text.trim())
        .map((s, idx) => {
          const start = Math.max(0, Math.min(info.duration - 0.1, Number(s.start) || 0));
          const end = Math.max(start + 0.3, Math.min(info.duration, Number(s.end) || start + 2));
          return {
            id: `seg-${Date.now()}-${idx}`,
            start: Number(start.toFixed(2)),
            end: Number(end.toFixed(2)),
            speakerId: speakerIds.has(s.speakerId) ? s.speakerId : speakers[0].id,
            text: s.text.trim(),
            emphasisWords: Array.isArray(s.emphasisWords) ? s.emphasisWords.slice(0, 3) : [],
          };
        }),
    );

    res.json({
      rawTranscript,
      hookTitle: parsed.hookTitle || '',
      hookSubtext: parsed.hookSubtext || '',
      speakers,
      segments,
      duration: info.duration,
      width: info.width,
      height: info.height,
    });
  } catch (err) {
    const mapped = getGeminiErrorMessage(err);
    res.status(mapped.status).json({ error: mapped.message });
  } finally {
    if (fs.existsSync(audioPath)) {
      fs.unlinkSync(audioPath);
    }
  }
});

const EXPORT_JOB_TTL_MS = 15 * 60 * 1000;

interface ExportJob {
  id: string;
  status: 'rendering' | 'done' | 'error';
  progress: number;
  filename: string;
  outputPath: string;
  assPath: string;
  size: number;
  error?: string;
  createdAt: number;
  timer?: NodeJS.Timeout;
}

const exportJobs = new Map<string, ExportJob>();

function scheduleJobCleanup(job: ExportJob) {
  if (job.timer) clearTimeout(job.timer);
  job.timer = setTimeout(() => {
    safeUnlink(job.assPath);
    safeUnlink(job.outputPath);
    exportJobs.delete(job.id);
  }, EXPORT_JOB_TTL_MS);
  job.timer.unref?.();
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function buildExportFilename(title?: string): string {
  const safeSlug = String(title || 'klipteks-reel')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'klipteks-reel';
  return `${safeSlug}-caption.mp4`;
}

function buildFfmpegExportArgs(
  videoPath: string,
  assPath: string,
  outputPath: string,
  startSec: number,
  durationSec: number,
): string[] {
  return [
    '-y',
    '-ss',
    startSec.toFixed(3),
    '-i',
    videoPath,
    '-t',
    durationSec.toFixed(3),
    '-vf',
    `ass='${escapeFfmpegFilterPath(assPath)}'`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath,
  ];
}

function runFfmpegExport(
  args: string[],
  durationSec: number,
  onProgress?: (pct: number) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let stdoutBuf = '';
    const totalUs = Math.max(100_000, durationSec * 1_000_000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const val = Number(line.slice('out_time_us='.length));
          if (Number.isFinite(val) && val >= 0) {
            onProgress?.(Math.min(99, Math.max(1, Math.round((val / totalUs) * 100))));
          }
        } else if (line === 'progress=end') {
          onProgress?.(99);
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-300)}`));
      }
    });
  });
}

async function prepareExportJob(body: {
  filename?: string;
  isDefaultClip?: boolean;
  title?: string;
  trim?: TrimRange;
  segments?: CaptionSegment[];
  style?: CaptionStyleConfig;
  hook?: HookTitleConfig;
  speakers?: SpeakerProfile[];
}): Promise<
  | { errorStatus: number; errorMessage: string }
  | {
      jobId: string;
      videoPath: string;
      assPath: string;
      outputPath: string;
      downloadName: string;
      startSec: number;
      durationSec: number;
    }
> {
  const videoPath = resolveSafeVideoPath(
    String(body.filename || ''),
    Boolean(body.isDefaultClip),
  );
  if (!videoPath) {
    return { errorStatus: 404, errorMessage: 'File video sumber tidak ditemukan.' };
  }
  if (!Array.isArray(body.segments) || !body.style || !body.hook || !body.trim) {
    return {
      errorStatus: 400,
      errorMessage: 'Data caption atau konfigurasi ekspor tidak lengkap.',
    };
  }

  const info = await probeVideo(videoPath);
  const startSec = Math.max(
    0,
    Math.min(info.duration - 0.5, Number(body.trim.start) || 0),
  );
  const endSec = Math.max(
    startSec + 0.5,
    Math.min(info.duration, Number(body.trim.end) || info.duration),
  );
  const effectiveTrim: TrimRange = {
    ...body.trim,
    start: startSec,
    end: endSec,
  };

  const jobId = crypto.randomUUID();
  const assPath = path.join(WORK_DIR, `${jobId}.ass`);
  const outputPath = path.join(WORK_DIR, `${jobId}.mp4`);
  const assContent = generateAss(
    body.segments,
    body.style,
    body.hook,
    Array.isArray(body.speakers) ? body.speakers : [],
    effectiveTrim,
    info.width || 1080,
    info.height || 1920,
  );
  fs.writeFileSync(assPath, assContent, 'utf8');

  return {
    jobId,
    videoPath,
    assPath,
    outputPath,
    downloadName: buildExportFilename(body.title),
    startSec,
    durationSec: endSec - startSec,
  };
}

// Async export workflow: avoids proxy timeouts and enables Range-chunked downloads for any file size
app.post('/api/export/start', async (req, res) => {
  try {
    const prep = await prepareExportJob(req.body || {});
    if ('errorStatus' in prep) {
      res.status(prep.errorStatus).json({ error: prep.errorMessage });
      return;
    }

    const job: ExportJob = {
      id: prep.jobId,
      status: 'rendering',
      progress: 0,
      filename: prep.downloadName,
      outputPath: prep.outputPath,
      assPath: prep.assPath,
      size: 0,
      createdAt: Date.now(),
    };
    exportJobs.set(job.id, job);
    scheduleJobCleanup(job);

    const args = buildFfmpegExportArgs(
      prep.videoPath,
      prep.assPath,
      prep.outputPath,
      prep.startSec,
      prep.durationSec,
    );

    void runFfmpegExport(args, prep.durationSec, (pct) => {
      job.progress = pct;
    })
      .then(() => {
        safeUnlink(job.assPath);
        const stat = fs.statSync(job.outputPath);
        job.size = stat.size;
        job.progress = 100;
        job.status = 'done';
        scheduleJobCleanup(job);
      })
      .catch((err) => {
        safeUnlink(job.assPath);
        safeUnlink(job.outputPath);
        job.status = 'error';
        job.error = err instanceof Error ? err.message : 'Gagal merender video dengan caption.';
        scheduleJobCleanup(job);
      });

    res.status(202).json({
      jobId: job.id,
      filename: job.filename,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal menyiapkan proses render MP4.',
    });
  }
});

app.get('/api/export/status/:jobId', (req, res) => {
  const { jobId } = req.params;
  if (!UUID_RE.test(jobId)) {
    res.status(400).json({ error: 'ID proses ekspor tidak valid.' });
    return;
  }
  const job = exportJobs.get(jobId);
  if (!job) {
    res.status(404).json({ error: 'Proses ekspor tidak ditemukan atau sudah kedaluwarsa.' });
    return;
  }
  res.json({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    filename: job.filename,
    size: job.size,
    error: job.error,
  });
});

app.get('/api/export/file/:jobId', (req, res) => {
  const { jobId } = req.params;
  if (!UUID_RE.test(jobId)) {
    res.status(400).json({ error: 'ID file ekspor tidak valid.' });
    return;
  }
  const job = exportJobs.get(jobId);
  if (!job || job.status !== 'done' || !fs.existsSync(job.outputPath)) {
    res.status(404).json({ error: 'File hasil render tidak ditemukan atau sudah kedaluwarsa.' });
    return;
  }

  const totalSize = fs.statSync(job.outputPath).size;
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', `attachment; filename="${job.filename}"`);
  res.setHeader('X-Export-Filename', job.filename);
  res.setHeader('Cache-Control', 'no-store');

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= totalSize) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));
    fs.createReadStream(job.outputPath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(job.outputPath).pipe(res);
});

app.post('/api/export', async (req, res) => {
  let assPath = '';
  let outputPath = '';
  const cleanup = () => {
    safeUnlink(assPath);
    safeUnlink(outputPath);
  };

  try {
    const prep = await prepareExportJob(req.body || {});
    if ('errorStatus' in prep) {
      res.status(prep.errorStatus).json({ error: prep.errorMessage });
      return;
    }
    assPath = prep.assPath;
    outputPath = prep.outputPath;

    const args = buildFfmpegExportArgs(
      prep.videoPath,
      assPath,
      outputPath,
      prep.startSec,
      prep.durationSec,
    );
    await runFfmpegExport(args, prep.durationSec);

    const stat = fs.statSync(outputPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${prep.downloadName}"`);
    res.setHeader('X-Export-Filename', prep.downloadName);

    const stream = fs.createReadStream(outputPath);
    stream.on('close', cleanup);
    stream.on('error', () => {
      cleanup();
      if (!res.headersSent) {
        res.status(500).end('Gagal mengirim file hasil ekspor.');
      }
    });
    stream.pipe(res);
  } catch (err) {
    cleanup();
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal merender video dengan caption.',
    });
  }
});

// Handle multer errors cleanly
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `Gagal unggah video: ${err.message}` });
      return;
    }
    if (err) {
      res.status(400).json({ error: err.message });
      return;
    }
    next();
  },
);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KlipTeks Studio running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
