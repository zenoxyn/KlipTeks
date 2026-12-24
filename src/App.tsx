import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Loader2,
  Sliders,
  Subtitles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { ExportModal } from './components/ExportModal';
import { StylePanel } from './components/StylePanel';
import { TranscriptPanel } from './components/TranscriptPanel';
import { VideoStage } from './components/VideoStage';
import { createDefaultProject } from './data/defaultProject';
import { CAPTION_PRESETS } from './data/presets';
import type {
  CaptionSegment,
  CaptionStyleConfig,
  HookTitleConfig,
  TrimRange,
  VideoProject,
} from './types/caption';
import {
  addSpeaker,
  findActiveSegment,
  generateSrt,
  mergeSegments,
  parsePastedTranscript,
  removeSpeakerAndReassign,
  renameSpeaker,
  splitSegment,
  tokenizeWords,
  updateSpeakerColor,
} from './utils/captions';

const STORAGE_KEY = 'klipteks-studio-project-v1';
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

async function readJsonResponse<T>(res: Response, fallbackError: string): Promise<T> {
  const raw = await res.text();
  let parsed: (T & { error?: string }) | null = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as T & { error?: string };
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    if (parsed?.error) {
      throw new Error(parsed.error);
    }
    if (res.status === 413) {
      throw new Error('Ukuran file terlalu besar untuk dikirim sekaligus.');
    }
    if (res.status === 504 || res.status === 502) {
      throw new Error(`${fallbackError} Server membutuhkan waktu terlalu lama (HTTP ${res.status}).`);
    }
    throw new Error(`${fallbackError} (HTTP ${res.status})`);
  }
  if (!parsed) {
    throw new Error(`${fallbackError} Respons server tidak valid.`);
  }
  return parsed;
}

function loadInitialProject(): VideoProject {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as VideoProject;
      if (parsed && parsed.sourceUrl && Array.isArray(parsed.segments) && parsed.style) {
        if (parsed.style.presetId === 'popup-biru' && parsed.style.popScale > 1) {
          parsed.style = { ...parsed.style, popScale: 1.0 };
        }
        return parsed;
      }
    }
  } catch {
    // Fallback to default seed project
  }
  return createDefaultProject();
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isDesktop;
}

export default function App() {
  const isDesktop = useIsDesktop();
  const [project, setProject] = useState<VideoProject>(loadInitialProject);
  const [currentTime, setCurrentTime] = useState(0.5);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(
    () => findActiveSegment(project.segments, 0.5)?.id ?? null,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'transkrip' | 'gaya'>('transkrip');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'error' | 'info'; message: string } | null>(
    null,
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentTimeRef = useRef(currentTime);
  const segmentsRef = useRef(project.segments);
  currentTimeRef.current = currentTime;
  segmentsRef.current = project.segments;

  // Persist project changes safely
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    } catch {
      // Ignore quota errors
    }
  }, [project]);

  // Keep active segment aligned after edits, deletes, paste, or transcription
  useEffect(() => {
    const t = videoRef.current?.currentTime ?? currentTimeRef.current;
    const nextId = findActiveSegment(project.segments, t)?.id ?? null;
    setActiveSegmentId((prev) => (prev === nextId ? prev : nextId));
  }, [project.segments]);

  const handleSeek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(project.duration, time));
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      setActiveSegmentId(findActiveSegment(segmentsRef.current, clamped)?.id ?? null);
    },
    [project.duration],
  );

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (project.trim.removeOutro && video.currentTime >= project.trim.end) {
        video.currentTime = project.trim.start;
      }
      void video.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      video.pause();
    }
  }, [project.trim.end, project.trim.removeOutro, project.trim.start]);

  const handleSkip = useCallback(
    (delta: number) => {
      const base = videoRef.current?.currentTime ?? currentTimeRef.current;
      handleSeek(base + delta);
    },
    [handleSeek],
  );

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  }, []);

  // Keyboard shortcuts (Space to play/pause, Left/Right to skip)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || isExportOpen) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkip(-2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkip(2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSkip, handleTogglePlay, isExportOpen]);

  const handleDurationDetected = useCallback(
    (duration: number, width: number, height: number) => {
      setProject((prev) => {
        if (
          Math.abs(prev.duration - duration) < 0.2 &&
          prev.width === width &&
          prev.height === height
        ) {
          return prev;
        }
        return {
          ...prev,
          duration: Number(duration.toFixed(2)),
          width,
          height,
          trim: prev.isDefaultClip
            ? prev.trim
            : {
                ...prev.trim,
                end: Number(duration.toFixed(2)),
                outroStart: Number(duration.toFixed(2)),
              },
        };
      });
    },
    [],
  );

  const handleApplyPreset = useCallback((presetId: string) => {
    const found = CAPTION_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setProject((prev) => ({
      ...prev,
      style: {
        presetId: found.id,
        ...found.config,
      },
      updatedAt: Date.now(),
    }));
  }, []);

  const handleUpdateStyle = useCallback((patch: Partial<CaptionStyleConfig>) => {
    setProject((prev) => ({
      ...prev,
      style: { ...prev.style, ...patch },
      updatedAt: Date.now(),
    }));
  }, []);

  const handleUpdateHook = useCallback((patch: Partial<HookTitleConfig>) => {
    setProject((prev) => ({
      ...prev,
      hook: { ...prev.hook, ...patch },
      updatedAt: Date.now(),
    }));
  }, []);

  const handleUpdateTrim = useCallback((patch: Partial<TrimRange>) => {
    setProject((prev) => ({
      ...prev,
      trim: { ...prev.trim, ...patch },
      updatedAt: Date.now(),
    }));
  }, []);

  const handleUpdateSegment = useCallback(
    (id: string, patch: Partial<CaptionSegment>) => {
      setProject((prev) => ({
        ...prev,
        segments: prev.segments.map((seg) => {
          if (seg.id !== id) return seg;
          const updated = { ...seg, ...patch };
          if (
            patch.text !== undefined ||
            patch.start !== undefined ||
            patch.end !== undefined
          ) {
            updated.words = tokenizeWords(updated.text, updated.start, updated.end);
          }
          return updated;
        }),
        updatedAt: Date.now(),
      }));
    },
    [],
  );

  const handleSplitSegment = useCallback((id: string) => {
    setProject((prev) => {
      const idx = prev.segments.findIndex((s) => s.id === id);
      if (idx === -1) return prev;
      const split = splitSegment(prev.segments[idx]);
      if (!split) return prev;
      const next = [...prev.segments];
      next.splice(idx, 1, split[0], split[1]);
      return { ...prev, segments: next, updatedAt: Date.now() };
    });
  }, []);

  const handleMergeWithNext = useCallback((id: string) => {
    setProject((prev) => {
      const idx = prev.segments.findIndex((s) => s.id === id);
      if (idx === -1 || idx >= prev.segments.length - 1) return prev;
      const merged = mergeSegments(prev.segments[idx], prev.segments[idx + 1]);
      const next = [...prev.segments];
      next.splice(idx, 2, merged);
      return { ...prev, segments: next, updatedAt: Date.now() };
    });
  }, []);

  const handleDeleteSegment = useCallback((id: string) => {
    setProject((prev) => ({
      ...prev,
      segments: prev.segments.filter((s) => s.id !== id),
      updatedAt: Date.now(),
    }));
  }, []);

  const handleRenameSpeaker = useCallback((speakerId: string, newName: string) => {
    setProject((prev) => ({
      ...prev,
      speakers: renameSpeaker(prev.speakers, speakerId, newName),
      updatedAt: Date.now(),
    }));
  }, []);

  const handleUpdateSpeakerColor = useCallback((speakerId: string, color: string) => {
    setProject((prev) => ({
      ...prev,
      speakers: updateSpeakerColor(prev.speakers, speakerId, color),
      updatedAt: Date.now(),
    }));
  }, []);

  const handleAddSpeaker = useCallback(() => {
    setProject((prev) => {
      const { speakers } = addSpeaker(prev.speakers);
      return { ...prev, speakers, updatedAt: Date.now() };
    });
  }, []);

  const handleDeleteSpeaker = useCallback((speakerId: string) => {
    setProject((prev) => {
      const next = removeSpeakerAndReassign(prev.speakers, prev.segments, speakerId);
      return {
        ...prev,
        speakers: next.speakers,
        segments: next.segments,
        updatedAt: Date.now(),
      };
    });
  }, []);

  const handleAddSegment = useCallback(() => {
    const now = videoRef.current?.currentTime ?? currentTimeRef.current;
    setProject((prev) => {
      const start = Number(Math.max(0, Math.min(prev.duration - 1, now)).toFixed(2));
      const end = Number(Math.min(prev.duration, start + 2.5).toFixed(2));
      const text = 'Tulis caption baru di sini';
      const newSeg: CaptionSegment = {
        id: `seg-${Date.now()}`,
        start,
        end,
        speakerId: prev.speakers[0]?.id || 'host',
        text,
        emphasisWords: [],
        words: tokenizeWords(text, start, end),
      };
      const next = [...prev.segments, newSeg].sort((a, b) => a.start - b.start);
      return { ...prev, segments: next, updatedAt: Date.now() };
    });
  }, []);

  const handleApplyTranscript = useCallback(
    (rawText: string, mode: 'replace' | 'append') => {
      setProject((prev) => {
        const lastEnd =
          mode === 'append' && prev.segments.length > 0
            ? prev.segments[prev.segments.length - 1].end
            : 0;
        const parsed = parsePastedTranscript(
          rawText,
          Math.max(prev.duration, lastEnd + 2),
          prev.speakers,
          mode === 'append' ? lastEnd : 0,
        );
        if (parsed.segments.length === 0) return prev;
        const nextSegments =
          mode === 'append'
            ? [...prev.segments, ...parsed.segments].sort((a, b) => a.start - b.start)
            : parsed.segments;
        setNotice({
          type: 'info',
          message:
            mode === 'append'
              ? `${parsed.segments.length} baris transkrip berhasil ditambahkan.`
              : `Transkrip berhasil diganti dengan ${parsed.segments.length} baris baru.`,
        });
        return {
          ...prev,
          speakers: parsed.speakers,
          segments: nextSegments,
          updatedAt: Date.now(),
        };
      });
    },
    [],
  );

  const handleQuickDownloadSrt = useCallback(() => {
    const srt = generateSrt(project.segments, project.trim);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug =
      project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) ||
      'klipteks';
    a.download = `${slug}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [project.segments, project.title, project.trim]);

  const handleResetProject = useCallback(() => {
    const fresh = createDefaultProject();
    setProject(fresh);
    currentTimeRef.current = 0.5;
    setCurrentTime(0.5);
    setActiveSegmentId(findActiveSegment(fresh.segments, 0.5)?.id ?? null);
    setNotice({
      type: 'info',
      message: 'Klip dikembalikan ke versi awal lengkap dengan caption bawaan.',
    });
  }, []);

  const runAiTranscription = useCallback(
    async (filename: string, isDefaultClip: boolean) => {
      setIsTranscribing(true);
      setNotice({
        type: 'info',
        message: 'Sedang mentranskripsi audio video secara otomatis...',
      });
      try {
        const res = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename, isDefaultClip }),
        });
        const data = await readJsonResponse<{
          speakers?: VideoProject['speakers'];
          segments?: VideoProject['segments'];
          hookTitle?: string;
          hookSubtext?: string;
        }>(res, 'Transkripsi otomatis gagal.');
        setProject((prev) => ({
          ...prev,
          speakers: data.speakers?.length ? data.speakers : prev.speakers,
          segments: data.segments?.length ? data.segments : prev.segments,
          hook: data.hookTitle
            ? {
                ...prev.hook,
                enabled: true,
                text: data.hookTitle,
                subtext: data.hookSubtext || '',
              }
            : prev.hook,
          updatedAt: Date.now(),
        }));
        setNotice({
          type: 'info',
          message: `Berhasil membuat ${data.segments?.length || 0} baris caption otomatis.`,
        });
      } catch (err) {
        setNotice({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Gagal menjalankan transkripsi otomatis.',
        });
      } finally {
        setIsTranscribing(false);
      }
    },
    [],
  );

  const handleVideoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_UPLOAD_BYTES) {
      setNotice({
        type: 'error',
        message: 'Ukuran video terlalu besar (maksimal 250 MB).',
      });
      return;
    }

    setIsUploading(true);
    setNotice({ type: 'info', message: `Menyiapkan unggahan "${file.name}"...` });

    try {
      const totalChunks = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_BYTES));
      const initRes = await fetch('/api/upload/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalName: file.name,
          totalSize: file.size,
          totalChunks,
        }),
      });
      const initData = await readJsonResponse<{ uploadId: string; chunkSize?: number }>(
        initRes,
        'Gagal memulai unggahan video.',
      );
      const chunkSize = initData.chunkSize || UPLOAD_CHUNK_BYTES;

      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const chunkBlob = file.slice(start, end);
        const pct = Math.round(((i + 1) / totalChunks) * 100);
        setNotice({
          type: 'info',
          message: `Mengunggah "${file.name}"... ${Math.min(99, Math.round((i / totalChunks) * 100))}%`,
        });

        const chunkRes = await fetch(
          `/api/upload/chunk/${encodeURIComponent(initData.uploadId)}/${i}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: chunkBlob,
          },
        );
        await readJsonResponse(chunkRes, 'Gagal mengunggah potongan video.');
        setNotice({
          type: 'info',
          message: `Mengunggah "${file.name}"... ${pct}%`,
        });
      }

      const completeRes = await fetch(
        `/api/upload/complete/${encodeURIComponent(initData.uploadId)}`,
        { method: 'POST' },
      );
      const data = await readJsonResponse<{
        filename: string;
        videoUrl: string;
        duration?: number;
        width?: number;
        height?: number;
      }>(completeRes, 'Gagal memproses video yang diunggah.');

      const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      setProject((prev) => ({
        ...prev,
        id: `upload-${Date.now()}`,
        title: baseTitle || 'Klip Video Baru',
        sourceUrl: data.videoUrl,
        sourceFilename: data.filename,
        isDefaultClip: false,
        width: data.width || 1080,
        height: data.height || 1920,
        duration: Number(data.duration || 10),
        trim: {
          start: 0,
          end: Number(data.duration || 10),
          removeOutro: false,
          outroStart: Number(data.duration || 10),
        },
        segments: [],
        hook: {
          ...prev.hook,
          text: baseTitle || 'Judul Klip Baru',
          subtext: '',
        },
        updatedAt: Date.now(),
      }));
      currentTimeRef.current = 0;
      setCurrentTime(0);
      setActiveSegmentId(null);
      setIsPlaying(false);
      setIsUploading(false);

      // Automatically trigger server-side Gemini transcription for the new video
      await runAiTranscription(data.filename, false);
    } catch (err) {
      setIsUploading(false);
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal mengunggah file video.',
      });
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#0B0C0E] text-[#F4F5F7]">
      {/* Hidden upload input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/*"
        onChange={handleVideoFileSelected}
        className="hidden"
        aria-label="Pilih file video"
      />

      {/* Top Bar Contract: 3 clean single-row zones */}
      <header className="h-14 shrink-0 px-4 lg:px-6 flex items-center justify-between gap-6 border-b border-[#20232A] bg-[#0F1115]">
        {/* Zone 1: Single-line brand wordmark */}
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-base font-extrabold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0">
            KlipTeks
          </span>
        </div>

        {/* Zone 2: Minimal single-line action links */}
        <nav
          aria-label="Aksi utama editor"
          className="flex items-center gap-1 sm:gap-4 text-xs font-medium text-[#A3AAB5]"
        >
          <button
            type="button"
            disabled={isUploading || isTranscribing}
            aria-label="Ganti video"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2 py-1.5 hover:text-[#F4F5F7] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isUploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Ganti Video</span>
          </button>

          <button
            type="button"
            disabled={isTranscribing || isUploading}
            aria-label="Transkrip ulang otomatis"
            onClick={() =>
              void runAiTranscription(project.sourceFilename, project.isDefaultClip)
            }
            className="inline-flex items-center gap-1.5 px-2 py-1.5 hover:text-[#F4F5F7] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isTranscribing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FACC15]" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">Transkrip Ulang</span>
          </button>

          <button
            type="button"
            onClick={handleQuickDownloadSrt}
            className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1.5 hover:text-[#F4F5F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh SRT</span>
          </button>
        </nav>

        {/* Zone 3: Primary CTA */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setIsExportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FACC15] hover:bg-[#FDE047] text-[#0B0C0E] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Ekspor MP4</span>
          </button>
        </div>
      </header>

      {/* Dismissable inline notice banner */}
      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`shrink-0 px-4 lg:px-6 py-2 flex items-center justify-between gap-3 text-xs border-b ${
            notice.type === 'error'
              ? 'bg-red-950/60 border-red-800/60 text-red-200'
              : 'bg-[#171B22] border-[#242934] text-[#D4D8DF]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.type === 'error' ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : isTranscribing || isUploading ? (
              <Loader2 className="w-3.5 h-3.5 text-[#FACC15] animate-spin shrink-0" />
            ) : null}
            <span className="break-words">{notice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Tutup pemberitahuan"
            className="p-1 rounded hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Studio Workspace (single mounted VideoStage for reliable videoRef & audio) */}
      {isDesktop ? (
        <main className="flex-1 min-h-0 grid grid-cols-[360px_minmax(0,1fr)_340px] xl:grid-cols-[380px_minmax(0,1fr)_360px] overflow-hidden">
          <TranscriptPanel
            segments={project.segments}
            speakers={project.speakers}
            activeSegmentId={activeSegmentId}
            duration={project.duration}
            onSeek={handleSeek}
            onUpdateSegment={handleUpdateSegment}
            onSplitSegment={handleSplitSegment}
            onMergeWithNext={handleMergeWithNext}
            onDeleteSegment={handleDeleteSegment}
            onAddSegment={handleAddSegment}
            onRenameSpeaker={handleRenameSpeaker}
            onUpdateSpeakerColor={handleUpdateSpeakerColor}
            onAddSpeaker={handleAddSpeaker}
            onDeleteSpeaker={handleDeleteSpeaker}
            onApplyTranscript={handleApplyTranscript}
          />

          <VideoStage
            videoUrl={project.sourceUrl}
            width={project.width}
            height={project.height}
            duration={project.duration}
            currentTime={currentTime}
            isPlaying={isPlaying}
            isMuted={isMuted}
            trim={project.trim}
            segments={project.segments}
            speakers={project.speakers}
            styleConfig={project.style}
            hook={project.hook}
            videoRef={videoRef}
            onTimeUpdate={setCurrentTime}
            onActiveSegmentChange={setActiveSegmentId}
            onPlayStateChange={setIsPlaying}
            onDurationDetected={handleDurationDetected}
            onTogglePlay={handleTogglePlay}
            onToggleMute={handleToggleMute}
            onSeek={handleSeek}
            onSkip={handleSkip}
          />

          <StylePanel
            styleConfig={project.style}
            hook={project.hook}
            trim={project.trim}
            duration={project.duration}
            isDefaultClip={project.isDefaultClip}
            onApplyPreset={handleApplyPreset}
            onUpdateStyle={handleUpdateStyle}
            onUpdateHook={handleUpdateHook}
            onUpdateTrim={handleUpdateTrim}
            onResetProject={handleResetProject}
          />
        </main>
      ) : (
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="h-[51%] min-h-[290px] shrink-0 border-b border-[#20232A] bg-[#0B0C0E]">
            <VideoStage
              videoUrl={project.sourceUrl}
              width={project.width}
              height={project.height}
              duration={project.duration}
              currentTime={currentTime}
              isPlaying={isPlaying}
              isMuted={isMuted}
              trim={project.trim}
              segments={project.segments}
              speakers={project.speakers}
              styleConfig={project.style}
              hook={project.hook}
              videoRef={videoRef}
              onTimeUpdate={setCurrentTime}
              onActiveSegmentChange={setActiveSegmentId}
              onPlayStateChange={setIsPlaying}
              onDurationDetected={handleDurationDetected}
              onTogglePlay={handleTogglePlay}
              onToggleMute={handleToggleMute}
              onSeek={handleSeek}
              onSkip={handleSkip}
            />
          </div>

          <div className="grid grid-cols-2 shrink-0 border-b border-[#20232A] bg-[#101216]">
            <button
              type="button"
              onClick={() => setMobileTab('transkrip')}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                mobileTab === 'transkrip'
                  ? 'border-[#FACC15] text-[#F4F5F7]'
                  : 'border-transparent text-[#8B929E]'
              }`}
            >
              <Subtitles className="w-3.5 h-3.5" />
              <span>Transkrip</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('gaya')}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                mobileTab === 'gaya'
                  ? 'border-[#FACC15] text-[#F4F5F7]'
                  : 'border-transparent text-[#8B929E]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Gaya & Hook</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {mobileTab === 'transkrip' ? (
              <TranscriptPanel
                segments={project.segments}
                speakers={project.speakers}
                activeSegmentId={activeSegmentId}
                duration={project.duration}
                onSeek={handleSeek}
                onUpdateSegment={handleUpdateSegment}
                onSplitSegment={handleSplitSegment}
                onMergeWithNext={handleMergeWithNext}
                onDeleteSegment={handleDeleteSegment}
                onAddSegment={handleAddSegment}
                onRenameSpeaker={handleRenameSpeaker}
                onUpdateSpeakerColor={handleUpdateSpeakerColor}
                onAddSpeaker={handleAddSpeaker}
                onDeleteSpeaker={handleDeleteSpeaker}
                onApplyTranscript={handleApplyTranscript}
              />
            ) : (
              <StylePanel
                styleConfig={project.style}
                hook={project.hook}
                trim={project.trim}
                duration={project.duration}
                isDefaultClip={project.isDefaultClip}
                onApplyPreset={handleApplyPreset}
                onUpdateStyle={handleUpdateStyle}
                onUpdateHook={handleUpdateHook}
                onUpdateTrim={handleUpdateTrim}
                onResetProject={handleResetProject}
              />
            )}
          </div>
        </main>
      )}

      <ExportModal
        isOpen={isExportOpen}
        project={project}
        onClose={() => setIsExportOpen(false)}
      />
    </div>
  );
}
