import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scissors,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CaptionSegment,
  CaptionStyleConfig,
  HookTitleConfig,
  SpeakerProfile,
  TrimRange,
} from '../types/caption';
import {
  buildActiveCaptionChunk,
  findActiveSegment,
  formatShortTime,
  formatTimestamp,
} from '../utils/captions';

interface VideoStageProps {
  videoUrl: string;
  width: number;
  height: number;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
  trim: TrimRange;
  segments: CaptionSegment[];
  speakers: SpeakerProfile[];
  styleConfig: CaptionStyleConfig;
  hook: HookTitleConfig;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onTimeUpdate: (time: number) => void;
  onActiveSegmentChange?: (segmentId: string | null) => void;
  onPlayStateChange: (playing: boolean) => void;
  onDurationDetected: (duration: number, width: number, height: number) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onSeek: (time: number) => void;
  onSkip: (delta: number) => void;
}

function hexToRgba(hex: string, opacity: number): string {
  const clean = hex.replace('#', '').trim();
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padStart(6, '0').slice(0, 6);
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

const VideoStageComponent: React.FC<VideoStageProps> = ({
  videoUrl,
  width,
  height,
  duration,
  currentTime,
  isPlaying,
  isMuted,
  trim,
  segments,
  speakers,
  styleConfig,
  hook,
  videoRef,
  onTimeUpdate,
  onActiveSegmentChange,
  onPlayStateChange,
  onDurationDetected,
  onTogglePlay,
  onToggleMute,
  onSeek,
  onSkip,
}) => {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const playheadTrackRef = useRef<HTMLDivElement | null>(null);
  const timeTextRef = useRef<HTMLSpanElement | null>(null);
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const [frameWidth, setFrameWidth] = useState(320);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [displayTime, setDisplayTime] = useState(currentTime);

  const lastCueKeyRef = useRef<string>('');
  const lastSegIdRef = useRef<string | null>(null);

  const latestRef = useRef({
    duration,
    trim,
    segments,
    styleConfig,
    onTimeUpdate,
    onActiveSegmentChange,
    onPlayStateChange,
  });
  latestRef.current = {
    duration,
    trim,
    segments,
    styleConfig,
    onTimeUpdate,
    onActiveSegmentChange,
    onPlayStateChange,
  };

  const writePlayheadDom = (time: number, totalDuration: number) => {
    const safeDur = Math.max(0.1, totalDuration);
    const pct = Math.min(100, Math.max(0, (time / safeDur) * 100));
    if (playheadTrackRef.current) {
      playheadTrackRef.current.style.transform = `translate3d(${pct}%, 0, 0)`;
    }
    if (timeTextRef.current) {
      timeTextRef.current.textContent = formatTimestamp(time);
    }
    if (sliderRef.current) {
      sliderRef.current.setAttribute('aria-valuenow', time.toFixed(1));
    }
  };

  const buildCueSignature = (
    time: number,
    segs: CaptionSegment[],
    cfg: CaptionStyleConfig,
    tr: TrimRange,
  ) => {
    const seg = findActiveSegment(segs, time);
    const chunk = seg
      ? buildActiveCaptionChunk(seg, time, cfg.displayMode, cfg.wordsPerChunk)
      : null;
    const trimmedOut = time < tr.start || time > tr.end ? 1 : 0;
    return {
      segId: seg?.id ?? null,
      cueKey: `${seg?.id ?? ''}|${chunk?.chunkIndex ?? -1}|${chunk?.activeWordIndex ?? -1}|${trimmedOut}`,
    };
  };

  // Sync external seeks / resets into local high-frequency state & DOM refs
  useEffect(() => {
    setDisplayTime(currentTime);
    writePlayheadDom(currentTime, duration);
    const { segId, cueKey } = buildCueSignature(currentTime, segments, styleConfig, trim);
    lastCueKeyRef.current = cueKey;
    if (segId !== lastSegIdRef.current) {
      lastSegIdRef.current = segId;
      onActiveSegmentChange?.(segId);
    }
  }, [currentTime, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recompute cue signature when user edits segments/style while paused
  useEffect(() => {
    if (isPlaying) return;
    const t = videoRef.current?.currentTime ?? displayTime;
    const { segId, cueKey } = buildCueSignature(t, segments, styleConfig, trim);
    lastCueKeyRef.current = cueKey;
    if (segId !== lastSegIdRef.current) {
      lastSegIdRef.current = segId;
      onActiveSegmentChange?.(segId);
    }
  }, [segments, styleConfig, trim, isPlaying]); // eslint-disable-line react-hooks/exhaustive-deps

  // Silky 60fps requestAnimationFrame loop during playback
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;

    const tick = () => {
      const video = videoRef.current;
      if (!video) return;

      const {
        duration: dur,
        trim: tr,
        segments: segs,
        styleConfig: cfg,
        onTimeUpdate: emitTime,
        onActiveSegmentChange: emitSeg,
        onPlayStateChange: emitPlay,
      } = latestRef.current;

      const t = video.currentTime;

      // Respect active trim end during continuous playback
      if (tr.removeOutro && tr.end > tr.start && t >= tr.end) {
        video.pause();
        video.currentTime = tr.start;
        writePlayheadDom(tr.start, dur);
        setDisplayTime(tr.start);
        const { segId, cueKey } = buildCueSignature(tr.start, segs, cfg, tr);
        lastCueKeyRef.current = cueKey;
        if (segId !== lastSegIdRef.current) {
          lastSegIdRef.current = segId;
          emitSeg?.(segId);
        }
        emitPlay(false);
        emitTime(tr.start);
        return;
      }

      // Direct DOM updates at display refresh rate (zero React re-renders)
      writePlayheadDom(t, dur);

      // Re-render caption overlay only when active segment/chunk/word changes
      const { segId, cueKey } = buildCueSignature(t, segs, cfg, tr);
      if (cueKey !== lastCueKeyRef.current) {
        lastCueKeyRef.current = cueKey;
        setDisplayTime(t);
      }
      if (segId !== lastSegIdRef.current) {
        lastSegIdRef.current = segId;
        emitSeg?.(segId);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, videoRef]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setFrameWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const aspectRatio = width > 0 && height > 0 ? width / height : 9 / 16;
  // Scale factor mapping 1080x1920 reference pixels to rendered preview pixels
  const refWidth = aspectRatio < 1 ? 1080 : 1920;
  const scale = frameWidth / refWidth;

  const activeSegment = useMemo(
    () => findActiveSegment(segments, displayTime),
    [segments, displayTime],
  );

  const activeChunk = useMemo(() => {
    if (!activeSegment) return null;
    return buildActiveCaptionChunk(
      activeSegment,
      displayTime,
      styleConfig.displayMode,
      styleConfig.wordsPerChunk,
    );
  }, [activeSegment, displayTime, styleConfig.displayMode, styleConfig.wordsPerChunk]);

  const speakerMap = useMemo(
    () => new Map(speakers.map((s) => [s.id, s])),
    [speakers],
  );
  const activeSpeaker = activeSegment ? speakerMap.get(activeSegment.speakerId) : null;

  const captionFontPx = Math.max(4, styleConfig.fontSize * scale);
  const outlinePx = Math.max(0, styleConfig.outlineWidth * scale);
  const hookFontPx = Math.max(4, hook.fontSize * scale);
  const hookSubPx = Math.max(3.5, 30 * scale);
  const speakerFontPx = Math.max(3.5, 28 * scale);

  const textShadowStyle = useMemo(() => {
    if (styleConfig.boxBackground || styleConfig.outlineWidth <= 0) return 'none';
    const c = styleConfig.outlineColor;
    const r = Math.max(0.15, outlinePx * 0.65);
    const dropAlpha = styleConfig.outlineWidth < 1 ? 0.35 + styleConfig.outlineWidth * 0.3 : 0.65;
    return [
      `${-r}px ${-r}px 0 ${c}`,
      `${r}px ${-r}px 0 ${c}`,
      `${-r}px ${r}px 0 ${c}`,
      `${r}px ${r}px 0 ${c}`,
      `0 ${-r}px 0 ${c}`,
      `0 ${r}px 0 ${c}`,
      `${-r}px 0 0 ${c}`,
      `${r}px 0 0 ${c}`,
      `0 ${Math.max(1, r * 1.1)}px ${Math.max(2.5, r * 1.6)}px rgba(0,0,0,${dropAlpha.toFixed(2)})`,
    ].join(', ');
  }, [styleConfig.boxBackground, styleConfig.outlineColor, styleConfig.outlineWidth, outlinePx]);

  const safeDuration = Math.max(0.1, duration);
  const playheadPct = Math.min(100, Math.max(0, (displayTime / safeDuration) * 100));
  const trimStartPct = Math.min(100, Math.max(0, (trim.start / safeDuration) * 100));
  const trimEndPct = Math.min(100, Math.max(trimStartPct, (trim.end / safeDuration) * 100));

  const effectiveDuration = Math.max(0, trim.end - trim.start);
  const isInTrimmedOut = displayTime < trim.start || displayTime > trim.end;

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nextTime = Number((ratio * safeDuration).toFixed(2));
    writePlayheadDom(nextTime, safeDuration);
    setDisplayTime(nextTime);
    onSeek(nextTime);
  };

  return (
    <section
      aria-label="Pratinjau video dan kontrol pemutar"
      className="flex flex-col items-center justify-between h-full w-full px-3 py-2 lg:px-6 lg:py-5 overflow-hidden"
    >
      {/* Top quiet info row */}
      <div className="w-full max-w-[440px] flex items-center justify-between gap-3 mb-1.5 lg:mb-2.5 text-xs text-[#8B929E]">
        <div className="flex items-center gap-2 min-w-0 truncate tabular-nums font-mono">
          <span>
            {width}×{height}
          </span>
          <span aria-hidden="true">·</span>
          <span>Durasi hasil {formatShortTime(effectiveDuration)}</span>
        </div>
        <button
          type="button"
          onClick={() => setShowSafeZone((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-[#A3AAB5] hover:text-[#F4F5F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] rounded px-1.5 py-1"
          aria-pressed={showSafeZone}
          aria-label="Tampilkan atau sembunyikan batas aman Reels"
        >
          {showSafeZone ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>Batas Reels</span>
        </button>
      </div>

      {/* Center 9:16 video stage */}
      <div className="flex-1 min-h-0 w-full flex items-center justify-center">
        <div
          ref={frameRef}
          data-testid="video-preview-stage"
          className="relative h-full max-h-full rounded-xl overflow-hidden bg-black border border-[#23272F] shadow-2xl select-none"
          style={{
            aspectRatio: `${width} / ${height}`,
            maxWidth: '100%',
          }}
        >
          <video
            ref={videoRef}
            src={videoUrl}
            playsInline
            muted={isMuted}
            preload="auto"
            onClick={onTogglePlay}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (Number.isFinite(v.duration) && v.duration > 0) {
                onDurationDetected(
                  v.duration,
                  v.videoWidth || width,
                  v.videoHeight || height,
                );
                if (currentTime > 0.05 && Math.abs(v.currentTime - currentTime) > 0.1) {
                  v.currentTime = Math.min(v.duration - 0.1, currentTime);
                }
              }
            }}
            onSeeked={(e) => {
              const t = e.currentTarget.currentTime;
              writePlayheadDom(t, duration);
              setDisplayTime(t);
              const { segId, cueKey } = buildCueSignature(t, segments, styleConfig, trim);
              lastCueKeyRef.current = cueKey;
              if (segId !== lastSegIdRef.current) {
                lastSegIdRef.current = segId;
                onActiveSegmentChange?.(segId);
              }
            }}
            onTimeUpdate={(e) => {
              // Keep as background-tab fallback for trim outro enforcement
              if (trim.removeOutro && trim.end > trim.start && e.currentTarget.currentTime >= trim.end) {
                e.currentTarget.pause();
                e.currentTarget.currentTime = trim.start;
                writePlayheadDom(trim.start, duration);
                setDisplayTime(trim.start);
                onPlayStateChange(false);
                onTimeUpdate(trim.start);
              }
            }}
            onPlay={() => onPlayStateChange(true)}
            onPause={(e) => {
              const t = e.currentTarget.currentTime;
              writePlayheadDom(t, duration);
              setDisplayTime(t);
              const { segId, cueKey } = buildCueSignature(t, segments, styleConfig, trim);
              lastCueKeyRef.current = cueKey;
              if (segId !== lastSegIdRef.current) {
                lastSegIdRef.current = segId;
                onActiveSegmentChange?.(segId);
              }
              onPlayStateChange(false);
              onTimeUpdate(t);
            }}
            onEnded={(e) => {
              const t = e.currentTarget.currentTime;
              writePlayheadDom(t, duration);
              setDisplayTime(t);
              onPlayStateChange(false);
              onTimeUpdate(t);
            }}
            className="w-full h-full object-contain bg-black cursor-pointer"
          />

          {/* Top Hook Banner Overlay */}
          {hook.enabled && hook.text.trim() && (
            <div
              data-testid="hook-overlay"
              className="pointer-events-none absolute left-0 right-0 flex flex-col items-center px-[7%] text-center"
              style={{
                top: `${hook.yPercent}%`,
                transform: 'translate3d(0, -50%, 0)',
              }}
            >
              <div
                className="font-extrabold leading-[1.15] rounded-md px-[0.45em] py-[0.25em] shadow-lg"
                style={{
                  backgroundColor: hook.accentColor,
                  color: '#0B0C0E',
                  fontSize: `${hookFontPx}px`,
                  fontFamily: `"${styleConfig.fontFamily}", sans-serif`,
                  maxWidth: '94%',
                  textWrap: 'balance',
                }}
              >
                {hook.text}
              </div>
              {hook.subtext.trim() && (
                <div
                  className="font-bold leading-snug mt-[0.4em]"
                  style={{
                    color: '#F4F5F7',
                    fontSize: `${hookSubPx}px`,
                    fontFamily: `"${styleConfig.fontFamily}", sans-serif`,
                    textShadow: '0 2px 6px rgba(0,0,0,0.9)',
                  }}
                >
                  {hook.subtext}
                </div>
              )}
            </div>
          )}

          {/* Synchronized Caption Overlay */}
          {activeSegment && activeChunk && !isInTrimmedOut && (
            <div
              data-testid="caption-overlay"
              className="pointer-events-none absolute left-0 right-0 flex flex-col items-center px-[6%] text-center"
              style={{
                top: `${styleConfig.yPercent}%`,
                transform: 'translate3d(0, -50%, 0)',
                willChange: 'transform',
              }}
            >
              {styleConfig.showSpeakerLabel && activeSpeaker && activeSpeaker.name.trim() && (
                <span
                  className="font-extrabold tracking-wider uppercase mb-[0.45em] rounded px-[0.55em] py-[0.18em]"
                  style={{
                    fontSize: `${speakerFontPx}px`,
                    color: activeSpeaker.color,
                    backgroundColor: 'rgba(11, 12, 14, 0.85)',
                    fontFamily: `"${styleConfig.fontFamily}", sans-serif`,
                  }}
                >
                  {activeSpeaker.name}
                </span>
              )}

              <div
                key={`${activeSegment.id}-${activeChunk.chunkIndex}`}
                className={`inline-flex flex-wrap items-center justify-center gap-x-[0.34em] gap-y-[0.1em] leading-[1.18] ${
                  styleConfig.displayMode === 'chunk-pop' ? 'kt-chunk-pop' : ''
                } ${
                  styleConfig.uppercase ? 'uppercase tracking-[0.015em]' : ''
                } ${styleConfig.boxBackground ? 'rounded-md px-[0.42em] py-[0.2em]' : ''}`}
                style={{
                  fontFamily: `"${styleConfig.fontFamily}", sans-serif`,
                  fontWeight: 800,
                  fontSize: `${captionFontPx}px`,
                  backgroundColor: styleConfig.boxBackground
                    ? hexToRgba(styleConfig.boxColor, styleConfig.boxOpacity)
                    : 'transparent',
                  textShadow: textShadowStyle,
                  maxWidth: '96%',
                }}
              >
                {activeChunk.words.map((word, idx) => {
                  const isActive = idx === activeChunk.activeWordIndex;
                  const color = isActive
                    ? styleConfig.highlightColor
                    : styleConfig.primaryColor;

                  const shouldPop =
                    isActive && styleConfig.displayMode !== 'full-line' && styleConfig.popScale > 1;
                  const popPadEm = shouldPop
                    ? Number(((styleConfig.popScale - 1) * 0.5 * Math.max(1.5, word.text.length * 0.48)).toFixed(3))
                    : 0;

                  return (
                    <span
                      key={`${activeSegment.id}-${activeChunk.chunkIndex}-${idx}-${shouldPop ? 'pop' : 'static'}`}
                      className={`inline-block ${shouldPop ? 'kt-word-pop' : ''}`}
                      style={
                        {
                          color,
                          '--kt-pop-scale': `${styleConfig.popScale}`,
                          transform: shouldPop ? `scale(${styleConfig.popScale})` : 'scale(1)',
                          marginInline: popPadEm > 0 ? `${popPadEm}em` : undefined,
                          WebkitTextStroke:
                            !styleConfig.boxBackground && styleConfig.outlineWidth > 0
                              ? `${Math.min(2.6, outlinePx * 0.58)}px ${styleConfig.outlineColor}`
                              : undefined,
                          paintOrder: 'stroke fill',
                        } as React.CSSProperties
                      }
                    >
                      {word.text}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Trimmed-out visual hint when scrubbed into outro */}
          {isInTrimmedOut && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-3">
              <div className="inline-flex items-center gap-1.5 rounded-md bg-black/85 border border-[#FACC15]/50 px-2.5 py-1 text-[11px] font-medium text-[#FACC15]">
                <Scissors className="w-3 h-3" />
                <span>Bagian ini akan dipotong saat ekspor</span>
              </div>
            </div>
          )}

          {/* Optional Instagram Reels UI Safe Zone Overlay */}
          {showSafeZone && (
            <div className="pointer-events-none absolute inset-0 border-2 border-dashed border-[#FACC15]/40">
              <div className="absolute top-0 inset-x-0 h-[11%] bg-black/35 border-b border-dashed border-[#FACC15]/40 flex items-end justify-center pb-1 text-[10px] font-mono text-[#FACC15]/80">
                Header Reels
              </div>
              <div className="absolute right-0 top-[46%] bottom-[16%] w-[16%] bg-black/35 border-l border-dashed border-[#FACC15]/40 flex items-center justify-center overflow-hidden">
                <span className="text-[10px] font-mono text-[#FACC15]/80 -rotate-90 whitespace-nowrap">
                  Ikon Reels
                </span>
              </div>
              <div className="absolute bottom-0 inset-x-0 h-[16%] bg-black/35 border-t border-dashed border-[#FACC15]/40 flex items-start justify-center pt-1 text-[10px] font-mono text-[#FACC15]/80">
                Deskripsi & audio Reels
              </div>
            </div>
          )}

          {/* Subtle center play button when paused */}
          {!isPlaying && (
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label="Putar video"
              className="absolute inset-0 m-auto w-10 h-10 lg:w-14 lg:h-14 rounded-full bg-black/60 hover:bg-black/75 border border-white/25 text-white flex items-center justify-center transition-transform duration-150 hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
            >
              <Play className="w-4 h-4 lg:w-6 lg:h-6 ml-0.5 fill-current" />
            </button>
          )}
        </div>
      </div>

      {/* Bottom Transport & Timeline Scrubber */}
      <div className="w-full max-w-[440px] mt-3 shrink-0 space-y-2.5">
        {/* Interactive Trim & Cue Timeline */}
        <div
          ref={sliderRef}
          role="slider"
          aria-label="Posisi waktu video"
          aria-valuemin={0}
          aria-valuemax={Number(safeDuration.toFixed(1))}
          aria-valuenow={Number(displayTime.toFixed(1))}
          tabIndex={0}
          onClick={handleTimelineClick}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              onSkip(2);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onSkip(-2);
            }
          }}
          className="relative h-7 rounded-md bg-[#16191F] border border-[#242830] overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
        >
          {/* Caption cue ticks */}
          {segments.map((seg) => {
            const left = (seg.start / safeDuration) * 100;
            const w = Math.max(0.5, ((seg.end - seg.start) / safeDuration) * 100);
            const active = activeSegment?.id === seg.id;
            return (
              <div
                key={seg.id}
                className="absolute top-1.5 bottom-1.5 rounded-[2px] transition-colors"
                style={{
                  left: `${left}%`,
                  width: `${w}%`,
                  backgroundColor: active
                    ? 'rgba(250, 204, 21, 0.55)'
                    : 'rgba(148, 163, 184, 0.24)',
                }}
              />
            );
          })}

          {/* Trimmed-out start overlay */}
          {trimStartPct > 0.2 && (
            <div
              className="absolute inset-y-0 left-0 bg-red-950/60 border-r border-red-400/70"
              style={{ width: `${trimStartPct}%` }}
            />
          )}

          {/* Trimmed-out outro overlay */}
          {trimEndPct < 99.8 && (
            <div
              className="absolute inset-y-0 right-0 bg-red-950/65 border-l border-[#FACC15]/80"
              style={{ width: `${100 - trimEndPct}%` }}
            />
          )}

          {/* Playhead line (GPU-composited translate3d updated at 60fps via ref) */}
          <div
            ref={playheadTrackRef}
            className="absolute inset-0 pointer-events-none"
            style={{
              transform: `translate3d(${playheadPct}%, 0, 0)`,
              willChange: 'transform',
            }}
          >
            <div className="w-[2px] h-full -ml-[1px] bg-[#FACC15] shadow-[0_0_8px_rgba(250,204,21,0.8)]" />
          </div>
        </div>

        {/* Transport buttons */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Jeda video' : 'Putar video'}
              className="w-10 h-10 rounded-lg bg-[#1A1D24] hover:bg-[#242832] border border-[#2A2F3A] text-[#F4F5F7] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 ml-0.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSkip(-5)}
              aria-label="Mundur 5 detik"
              className="w-9 h-9 rounded-lg hover:bg-[#1A1D24] text-[#A3AAB5] hover:text-[#F4F5F7] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onSkip(5)}
              aria-label="Maju 5 detik"
              className="w-9 h-9 rounded-lg hover:bg-[#1A1D24] text-[#A3AAB5] hover:text-[#F4F5F7] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
            >
              <RotateCw className="w-4 h-4" />
            </button>
          </div>

          <div
            data-testid="time-readout"
            className="font-mono text-xs tabular-nums text-[#D4D8DF]"
          >
            <span ref={timeTextRef}>{formatTimestamp(displayTime)}</span>
            <span className="text-[#6B7280] mx-1.5">/</span>
            <span className="text-[#8B929E]">{formatTimestamp(duration)}</span>
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Nyalakan suara' : 'Bisukan suara'}
            className="w-9 h-9 rounded-lg hover:bg-[#1A1D24] text-[#A3AAB5] hover:text-[#F4F5F7] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </section>
  );
};

export const VideoStage = React.memo(VideoStageComponent);
