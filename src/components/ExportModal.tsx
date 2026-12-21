import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  Film,
  Loader2,
  X,
} from 'lucide-react';
import { CAPTION_PRESETS } from '../data/presets';
import type { VideoProject } from '../types/caption';
import { formatShortTime, generateAss, generateSrt } from '../utils/captions';

const CHUNK_THRESHOLD_BYTES = 12 * 1024 * 1024;
const DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

interface ExportModalProps {
  isOpen: boolean;
  project: VideoProject;
  onClose: () => void;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = await response.json();
    if (data?.error) return String(data.error);
  } catch {
    // Non-JSON proxy error
  }
  return `${fallback} (HTTP ${response.status})`;
}

async function downloadExportBlob(
  jobId: string,
  totalSize: number,
  onProgress: (pct: number) => void,
): Promise<Blob> {
  const fileUrl = `/api/export/file/${encodeURIComponent(jobId)}`;
  if (!totalSize || totalSize <= CHUNK_THRESHOLD_BYTES) {
    const res = await fetch(fileUrl);
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, 'Gagal mengunduh hasil render MP4.'));
    }
    onProgress(100);
    return res.blob();
  }

  const parts: ArrayBuffer[] = [];
  let offset = 0;
  while (offset < totalSize) {
    const end = Math.min(totalSize - 1, offset + DOWNLOAD_CHUNK_BYTES - 1);
    const res = await fetch(fileUrl, {
      headers: { Range: `bytes=${offset}-${end}` },
    });
    if (!res.ok && res.status !== 206) {
      throw new Error(await readErrorMessage(res, 'Gagal mengunduh potongan video MP4.'));
    }
    const chunk = await res.arrayBuffer();
    if (chunk.byteLength === 0) {
      throw new Error('Koneksi terputus saat mengunduh video MP4.');
    }
    parts.push(chunk);
    offset += chunk.byteLength;
    onProgress(Math.min(100, Math.round((offset / totalSize) * 100)));
  }

  return new Blob(parts, { type: 'video/mp4' });
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  project,
  onClose,
}) => {
  const [status, setStatus] = useState<'idle' | 'rendering' | 'downloading' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState('');
  const [fileSizeMb, setFileSizeMb] = useState('');
  const cancelledRef = useRef(false);
  const downloadUrlRef = useRef<string | null>(null);

  useEffect(() => {
    downloadUrlRef.current = downloadUrl;
  }, [downloadUrl]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
    };
  }, []);

  const isBusy = status === 'rendering' || status === 'downloading';

  useEffect(() => {
    if (!isOpen) return;
    cancelledRef.current = false;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, isBusy]);

  if (!isOpen) return null;

  const presetName =
    CAPTION_PRESETS.find((p) => p.id === project.style.presetId)?.name || 'Kustom';
  const effectiveDuration = Math.max(0, project.trim.end - project.trim.start);

  const handleDownloadSrt = () => {
    const srt = generateSrt(project.segments, project.trim);
    const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'klipteks';
    downloadTextFile(`${slug}.srt`, srt, 'text/plain;charset=utf-8');
  };

  const handleDownloadAss = () => {
    const ass = generateAss(
      project.segments,
      project.style,
      project.hook,
      project.speakers,
      project.trim,
      project.width,
      project.height,
    );
    const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'klipteks';
    downloadTextFile(`${slug}.ass`, ass, 'text/plain;charset=utf-8');
  };

  const handleRenderMp4 = async () => {
    cancelledRef.current = false;
    setStatus('rendering');
    setProgress(0);
    setErrorMsg('');
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }

    try {
      const startRes = await fetch('/api/export/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: project.sourceFilename,
          isDefaultClip: project.isDefaultClip,
          title: project.title,
          trim: project.trim,
          segments: project.segments,
          style: project.style,
          hook: project.hook,
          speakers: project.speakers,
        }),
      });

      if (!startRes.ok) {
        throw new Error(await readErrorMessage(startRes, 'Gagal memulai render video MP4.'));
      }

      const startData = (await startRes.json()) as {
        jobId: string;
        filename?: string;
      };
      const jobId = startData.jobId;
      let outName = startData.filename || 'klipteks-reel-caption.mp4';
      let totalSize = 0;

      // Poll ffmpeg render status so long videos never hit proxy request timeouts
      const deadline = Date.now() + 5 * 60 * 1000;
      while (!cancelledRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 650));
        if (cancelledRef.current) return;

        const statusRes = await fetch(`/api/export/status/${encodeURIComponent(jobId)}`);
        if (!statusRes.ok) {
          throw new Error(await readErrorMessage(statusRes, 'Gagal mengecek status render MP4.'));
        }
        const job = (await statusRes.json()) as {
          status: 'rendering' | 'done' | 'error';
          progress?: number;
          filename?: string;
          size?: number;
          error?: string;
        };

        if (job.filename) outName = job.filename;
        if (typeof job.progress === 'number') setProgress(job.progress);

        if (job.status === 'done') {
          totalSize = Number(job.size || 0);
          break;
        }
        if (job.status === 'error') {
          throw new Error(job.error || 'Gagal merender video MP4.');
        }
        if (Date.now() > deadline) {
          throw new Error('Waktu render habis. Coba potong durasi video lebih pendek.');
        }
      }

      if (cancelledRef.current) return;
      setStatus('downloading');
      setProgress(0);

      const blob = await downloadExportBlob(jobId, totalSize, (pct) => {
        if (!cancelledRef.current) setProgress(pct);
      });
      if (cancelledRef.current) return;

      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
      setDownloadName(outName);
      setFileSizeMb((blob.size / (1024 * 1024)).toFixed(1));
      setStatus('done');

      // Trigger automatic file download
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      if (cancelledRef.current) return;
      setStatus('error');
      setErrorMsg(
        err instanceof Error ? err.message : 'Terjadi kendala saat merender MP4.',
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-xl bg-[#13161B] border border-[#262B35] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222630]">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#FACC15]" />
            <h2 id="export-modal-title" className="text-sm font-semibold text-[#F4F5F7]">
              Ekspor Video & Subtitle
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Tutup jendela ekspor"
            className="p-1.5 rounded-md text-[#8B929E] hover:text-[#F4F5F7] hover:bg-[#1E222B] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Summary */}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div className="flex flex-col">
              <dt className="text-[#8B929E]">Resolusi</dt>
              <dd className="font-mono tabular-nums text-[#F4F5F7] font-medium mt-0.5">
                {project.width} × {project.height} (H.264)
              </dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-[#8B929E]">Durasi Akhir</dt>
              <dd className="font-mono tabular-nums text-[#F4F5F7] font-medium mt-0.5">
                {formatShortTime(effectiveDuration)}
              </dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-[#8B929E]">Gaya Caption</dt>
              <dd className="text-[#F4F5F7] font-medium mt-0.5">{presetName}</dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-[#8B929E]">Judul Hook</dt>
              <dd className="text-[#F4F5F7] font-medium mt-0.5">
                {project.hook.enabled ? 'Aktif' : 'Nonaktif'}
              </dd>
            </div>
          </dl>

          {/* Status banners */}
          {isBusy && (
            <div className="p-3.5 rounded-lg bg-[#1A1E26] border border-[#2B313D] text-xs text-[#E5E7EB] space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 text-[#FACC15] animate-spin shrink-0" />
                  <span className="font-semibold">
                    {status === 'rendering'
                      ? 'Menempelkan caption ke MP4...'
                      : 'Menyiapkan file unduhan MP4...'}
                  </span>
                </div>
                <span className="font-mono tabular-nums text-[#FACC15] font-semibold">
                  {progress}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#0E1014] overflow-hidden">
                <div
                  className="h-full bg-[#FACC15] transition-all duration-300"
                  style={{ width: `${Math.max(4, progress)}%` }}
                />
              </div>
              <div className="text-[#8B929E] text-[11px]">
                {status === 'rendering'
                  ? 'Proses berjalan di server sampai selesai — jangan tutup tab ini.'
                  : 'File sedang diunduh ke perangkat Anda.'}
              </div>
            </div>
          )}

          {status === 'done' && downloadUrl && (
            <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-700/50 space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5 text-emerald-300">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold">Video MP4 berhasil dirender</div>
                  <div className="text-emerald-200/80 mt-0.5 font-mono tabular-nums">
                    {downloadName} · {fileSizeMb} MB
                  </div>
                </div>
              </div>
              <a
                href={downloadUrl}
                download={downloadName}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#0B0C0E] font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Ulang MP4</span>
              </a>
            </div>
          )}

          {status === 'error' && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-700/50 text-xs text-red-200">
              <AlertCircle className="w-4 h-4 mt-0.5 text-red-400 shrink-0" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}

          {/* Primary action */}
          <button
            type="button"
            disabled={isBusy}
            onClick={handleRenderMp4}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#FACC15] hover:bg-[#FDE047] disabled:opacity-60 text-[#0B0C0E] text-sm font-bold transition-colors cursor-pointer"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {status === 'rendering' ? `Merender MP4 (${progress}%)...` : 'Mengunduh MP4...'}
                </span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Render & Unduh MP4</span>
              </>
            )}
          </button>

          {/* Secondary subtitle-only downloads */}
          <div className="pt-4 border-t border-[#222630] space-y-2">
            <p className="text-[11px] text-[#8B929E]">
              Atau unduh file subtitle terpisah untuk CapCut / Premiere:
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleDownloadSrt}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#1A1D24] hover:bg-[#232833] border border-[#2A2F3A] text-xs font-medium text-[#E5E7EB] transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Unduh .SRT</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadAss}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#1A1D24] hover:bg-[#232833] border border-[#2A2F3A] text-xs font-medium text-[#E5E7EB] transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Unduh .ASS</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
