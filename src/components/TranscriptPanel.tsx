import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  Merge,
  Play,
  Plus,
  Search,
  Split,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { CaptionSegment, SpeakerProfile } from '../types/caption';
import {
  formatTimestamp,
  formatTranscriptText,
  parsePastedTranscript,
} from '../utils/captions';

interface TranscriptPanelProps {
  segments: CaptionSegment[];
  speakers: SpeakerProfile[];
  activeSegmentId: string | null;
  duration: number;
  onSeek: (time: number) => void;
  onUpdateSegment: (id: string, patch: Partial<CaptionSegment>) => void;
  onSplitSegment: (id: string) => void;
  onMergeWithNext: (id: string) => void;
  onDeleteSegment: (id: string) => void;
  onAddSegment: () => void;
  onRenameSpeaker: (id: string, name: string) => void;
  onUpdateSpeakerColor: (id: string, color: string) => void;
  onAddSpeaker: () => void;
  onDeleteSpeaker: (id: string) => void;
  onApplyTranscript: (rawText: string, mode: 'replace' | 'append') => void;
}

const TranscriptPanelComponent: React.FC<TranscriptPanelProps> = ({
  segments,
  speakers,
  activeSegmentId,
  duration,
  onSeek,
  onUpdateSegment,
  onSplitSegment,
  onMergeWithNext,
  onDeleteSegment,
  onAddSegment,
  onRenameSpeaker,
  onUpdateSpeakerColor,
  onAddSpeaker,
  onDeleteSpeaker,
  onApplyTranscript,
}) => {
  const [search, setSearch] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isEditingText, setIsEditingText] = useState(false);
  const [showSpeakerManager, setShowSpeakerManager] = useState(false);
  const [showCopasPanel, setShowCopasPanel] = useState(false);
  const [copasTab, setCopasTab] = useState<'salin' | 'tempel'>('salin');
  const [includeTimestamps, setIncludeTimestamps] = useState(false);
  const [includeSpeakers, setIncludeSpeakers] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteMode, setPasteMode] = useState<'replace' | 'append'>('replace');
  const [copyFeedback, setCopyFeedback] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLDivElement | null>(null);
  const copyFeedbackTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimer.current !== null) {
        window.clearTimeout(copyFeedbackTimer.current);
      }
    };
  }, []);

  const copyTextValue = useMemo(
    () =>
      formatTranscriptText(segments, speakers, {
        includeTimestamps,
        includeSpeakers,
      }),
    [segments, speakers, includeTimestamps, includeSpeakers],
  );

  const parsedPreviewCount = useMemo(() => {
    if (!pasteText.trim()) return 0;
    return parsePastedTranscript(pasteText, duration, speakers).segments.length;
  }, [pasteText, duration, speakers]);

  const handleCopyToClipboard = async (text: string) => {
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopyFeedback(true);
      if (copyFeedbackTimer.current !== null) {
        window.clearTimeout(copyFeedbackTimer.current);
      }
      copyFeedbackTimer.current = window.setTimeout(() => {
        setCopyFeedback(false);
      }, 2000);
    }
  };

  const speakerMap = useMemo(
    () => new Map(speakers.map((s) => [s.id, s])),
    [speakers],
  );

  const segmentIndexMap = useMemo(
    () => new Map(segments.map((s, idx) => [s.id, idx])),
    [segments],
  );

  useEffect(() => {
    if (isEditingText || !activeRef.current || !listRef.current) return;
    const list = listRef.current;
    const row = activeRef.current;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top < listRect.top + 8 || rowRect.bottom > listRect.bottom - 8) {
      const offsetTop = rowRect.top - listRect.top + list.scrollTop;
      const targetTop = Math.max(0, offsetTop - (list.clientHeight - rowRect.height) / 2);
      list.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [activeSegmentId, isEditingText]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return segments.filter((seg) => {
      if (speakerFilter !== 'all' && seg.speakerId !== speakerFilter) return false;
      if (q && !seg.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [segments, search, speakerFilter]);

  return (
    <aside
      aria-label="Daftar transkrip dan edit caption"
      className="flex flex-col h-full w-full bg-[#101216] lg:border-r border-[#20232A] overflow-hidden"
    >
      {/* Header & Search */}
      <div className="p-4 border-b border-[#20232A] space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#F4F5F7]">Transkrip Caption</h2>
            <p className="text-xs text-[#8B929E] tabular-nums mt-0.5">
              {segments.length} baris · klik teks untuk edit
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!showSpeakerManager) setShowCopasPanel(false);
                setShowSpeakerManager((v) => !v);
              }}
              aria-expanded={showSpeakerManager}
              aria-controls="speaker-manager-panel"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] ${
                showSpeakerManager
                  ? 'bg-[#FACC15] border-[#FACC15] text-[#0B0C0E] font-semibold'
                  : 'bg-[#1B1F27] hover:bg-[#252A35] border-[#2B303C] text-[#D4D8DF]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Pembicara</span>
            </button>
            <button
              type="button"
              onClick={onAddSegment}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#1B1F27] hover:bg-[#252A35] border border-[#2B303C] text-[#F4F5F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah</span>
            </button>
          </div>
        </div>

        {/* Collapsible speaker rename & color manager */}
        {showSpeakerManager && (
          <div
            id="speaker-manager-panel"
            aria-label="Kelola nama dan warna pembicara"
            className="rounded-lg bg-[#14171D] border border-[#262B35] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F4F5F7]">
                Atur Nama Pembicara
              </span>
              <button
                type="button"
                onClick={() => setShowSpeakerManager(false)}
                aria-label="Tutup panel pembicara"
                className="p-0.5 rounded text-[#8B929E] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2">
              {speakers.map((sp, idx) => (
                <div key={sp.id} className="flex items-center gap-2">
                  <label
                    className="relative w-6 h-6 rounded-full border border-white/20 shrink-0 cursor-pointer overflow-hidden"
                    style={{ backgroundColor: sp.color }}
                    title={`Ganti warna ${sp.name || `Pembicara ${idx + 1}`}`}
                  >
                    <span className="sr-only">
                      Warna pembicara {sp.name || idx + 1}
                    </span>
                    <input
                      type="color"
                      value={sp.color}
                      onChange={(e) => onUpdateSpeakerColor(sp.id, e.target.value)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                  </label>
                  <input
                    type="text"
                    value={sp.name}
                    onChange={(e) => onRenameSpeaker(sp.id, e.target.value)}
                    placeholder={`Pembicara ${idx + 1}`}
                    aria-label={`Nama pembicara ${idx + 1}`}
                    className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-md bg-[#0E1014] border border-[#262B35] text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FACC15]/70"
                  />
                  {speakers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (speakerFilter === sp.id) setSpeakerFilter('all');
                        onDeleteSpeaker(sp.id);
                      }}
                      title={`Hapus pembicara ${sp.name}`}
                      aria-label={`Hapus pembicara ${sp.name || idx + 1}`}
                      className="p-1.5 rounded hover:bg-red-950/60 text-[#8B929E] hover:text-red-400 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={onAddSpeaker}
              className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md bg-[#1C212A] hover:bg-[#252B37] border border-[#2B313D] text-[#E5E7EB] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Pembicara</span>
            </button>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kata..."
              aria-label="Cari teks caption"
              className="w-full h-9 pl-8 pr-3 text-xs rounded-md bg-[#16191F] border border-[#262A33] text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FACC15]/70"
            />
          </div>
          <select
            value={speakerFilter}
            onChange={(e) => setSpeakerFilter(e.target.value)}
            aria-label="Filter pembicara"
            className="h-9 px-2.5 text-xs rounded-md bg-[#16191F] border border-[#262A33] text-[#D4D8DF] focus:outline-none focus:border-[#FACC15]/70 cursor-pointer max-w-[120px] truncate"
          >
            <option value="all">Semua</option>
            {speakers.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name || 'Tanpa nama'}
              </option>
            ))}
          </select>
        </div>

        {/* Compact Copy / Paste Transcript Strip */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleCopyToClipboard(copyTextValue)}
              disabled={segments.length === 0}
              title={
                includeSpeakers && includeTimestamps
                  ? 'Salin transkrip beserta nama pembicara dan waktu'
                  : includeSpeakers
                  ? 'Salin transkrip beserta nama pembicara'
                  : includeTimestamps
                  ? 'Salin transkrip beserta waktu'
                  : 'Salin teks transkrip polos'
              }
              className={`flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] ${
                copyFeedback
                  ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                  : 'bg-[#16191F] hover:bg-[#1F242E] border-[#262A33] text-[#D4D8DF]'
              }`}
            >
              {copyFeedback ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Tersalin!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Salin Teks</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!showCopasPanel) {
                  setShowSpeakerManager(false);
                  setCopasTab('tempel');
                }
                setShowCopasPanel((v) => !v);
              }}
              aria-expanded={showCopasPanel}
              aria-controls="copas-transcript-panel"
              className={`flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] ${
                showCopasPanel
                  ? 'bg-[#FACC15] border-[#FACC15] text-[#0B0C0E] font-semibold'
                  : 'bg-[#16191F] hover:bg-[#1F242E] border-[#262A33] text-[#D4D8DF]'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Copas Transkrip</span>
            </button>
          </div>

          <div
            aria-label="Opsi format salin transkrip"
            className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#8B929E]"
          >
            <span>Sertakan saat salin:</span>
            <div className="flex items-center gap-3 text-[#C5CBD6]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-[#F4F5F7]">
                <input
                  type="checkbox"
                  checked={includeSpeakers}
                  onChange={(e) => setIncludeSpeakers(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#FACC15] cursor-pointer"
                />
                <span>Pembicara</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-[#F4F5F7]">
                <input
                  type="checkbox"
                  checked={includeTimestamps}
                  onChange={(e) => setIncludeTimestamps(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#FACC15] cursor-pointer"
                />
                <span>Waktu</span>
              </label>
            </div>
          </div>
        </div>

        {/* Collapsible Copy / Paste Transcript Drawer */}
        {showCopasPanel && (
          <div
            id="copas-transcript-panel"
            aria-label="Salin atau tempel teks transkrip caption"
            className="rounded-lg bg-[#14171D] border border-[#262B35] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-md bg-[#0E1014] border border-[#222630] p-0.5">
                <button
                  type="button"
                  onClick={() => setCopasTab('salin')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    copasTab === 'salin'
                      ? 'bg-[#252A34] text-[#F4F5F7]'
                      : 'text-[#8B929E] hover:text-[#D4D8DF]'
                  }`}
                >
                  Salin
                </button>
                <button
                  type="button"
                  onClick={() => setCopasTab('tempel')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    copasTab === 'tempel'
                      ? 'bg-[#252A34] text-[#F4F5F7]'
                      : 'text-[#8B929E] hover:text-[#D4D8DF]'
                  }`}
                >
                  Tempel
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowCopasPanel(false)}
                aria-label="Tutup panel copas transkrip"
                className="p-0.5 rounded text-[#8B929E] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {copasTab === 'salin' ? (
              <div className="space-y-2">
                <textarea
                  readOnly
                  rows={5}
                  value={copyTextValue}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Pratinjau teks transkrip siap salin"
                  className="w-full resize-none rounded-md bg-[#0E1014] border border-[#262B35] px-2.5 py-2 text-xs leading-relaxed text-[#E5E7EB] focus:outline-none focus:border-[#FACC15]/70"
                />

                <button
                  type="button"
                  onClick={() => handleCopyToClipboard(copyTextValue)}
                  disabled={!copyTextValue}
                  className={`w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-40 ${
                    copyFeedback
                      ? 'bg-emerald-500 text-[#0B0C0E]'
                      : 'bg-[#FACC15] hover:bg-[#FDE047] text-[#0B0C0E]'
                  }`}
                >
                  {copyFeedback ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Berhasil Disalin!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin ke Clipboard</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <textarea
                  rows={5}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={'Tempel teks per baris, format SRT, atau:\n[0:00.0] Host: Halo semuanya!\n[0:03.2] Guest: Hai, apa kabar?'}
                  aria-label="Tempel transkrip caption di sini"
                  className="w-full resize-none rounded-md bg-[#0E1014] border border-[#262B35] px-2.5 py-2 text-xs leading-relaxed text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FACC15]/70"
                />

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-3 text-[#C5CBD6]">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        name="paste-mode"
                        checked={pasteMode === 'replace'}
                        onChange={() => setPasteMode('replace')}
                        className="accent-[#FACC15] cursor-pointer"
                      />
                      <span>Ganti semua</span>
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        name="paste-mode"
                        checked={pasteMode === 'append'}
                        onChange={() => setPasteMode('append')}
                        className="accent-[#FACC15] cursor-pointer"
                      />
                      <span>Tambahkan</span>
                    </label>
                  </div>
                  <span className="font-mono tabular-nums text-[#8B929E]">
                    {parsedPreviewCount} baris
                  </span>
                </div>

                <button
                  type="button"
                  disabled={parsedPreviewCount === 0}
                  onClick={() => {
                    onApplyTranscript(pasteText, pasteMode);
                    setPasteText('');
                    setShowCopasPanel(false);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-md bg-[#FACC15] hover:bg-[#FDE047] disabled:opacity-40 text-[#0B0C0E] transition-colors cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Terapkan Transkrip</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Caption cue list */}
      <div ref={listRef} className="flex-1 overflow-y-auto divide-y divide-[#1C1F26]">
        {filtered.length === 0 ? (
          <div className="px-5 py-12 text-center space-y-2">
            <p className="text-sm font-medium text-[#D4D8DF]">
              Tidak ada baris yang cocok
            </p>
            <p className="text-xs text-[#8B929E]">
              Ubah kata kunci pencarian atau filter pembicara.
            </p>
            {(search || speakerFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSpeakerFilter('all');
                }}
                className="mt-2 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1E222B] hover:bg-[#282D38] text-[#F4F5F7] cursor-pointer"
              >
                Reset filter
              </button>
            )}
          </div>
        ) : (
          filtered.map((seg) => {
            const indexInAll = segmentIndexMap.get(seg.id) ?? -1;
            const isActive = activeSegmentId === seg.id;
            const isSelected = selectedId === seg.id;
            const speaker = speakerMap.get(seg.speakerId);
            const canMergeNext = indexInAll >= 0 && indexInAll < segments.length - 1;
            const wordTokens = seg.text.trim().split(/\s+/).filter(Boolean);

            return (
              <div
                key={seg.id}
                ref={isActive ? activeRef : undefined}
                data-testid="transcript-row"
                data-active={isActive ? 'true' : 'false'}
                className={`px-4 py-3 transition-colors ${
                  isActive
                    ? 'bg-[#181B22]'
                    : isSelected
                    ? 'bg-[#14171D]'
                    : 'hover:bg-[#14171D]/70'
                }`}
              >
                {/* Meta row: unboxed typography with separator */}
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(seg.id);
                        onSeek(seg.start);
                      }}
                      aria-label={`Putar mulai detik ${formatTimestamp(seg.start)}`}
                      className={`inline-flex items-center gap-1 hover:text-[#FACC15] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        isActive ? 'text-[#FACC15]' : 'text-[#8B929E]'
                      }`}
                    >
                      <Play className="w-2.5 h-2.5 fill-current" />
                      <span>{formatTimestamp(seg.start)}</span>
                    </button>
                    <span className="text-[#4B5563]" aria-hidden="true">
                      –
                    </span>
                    <span className="text-[#6B7280]">{formatTimestamp(seg.end)}</span>
                    <span className="text-[#374151]" aria-hidden="true">
                      ·
                    </span>
                    <select
                      value={seg.speakerId}
                      onChange={(e) =>
                        onUpdateSegment(seg.id, { speakerId: e.target.value })
                      }
                      aria-label={`Pembicara baris ${indexInAll + 1}`}
                      className="bg-transparent text-[11px] font-sans font-medium focus:outline-none cursor-pointer"
                      style={{ color: speaker?.color || '#D4D8DF' }}
                    >
                      {speakers.map((sp) => (
                        <option
                          key={sp.id}
                          value={sp.id}
                          className="bg-[#16191F] text-[#F4F5F7]"
                        >
                          {sp.name || 'Tanpa nama'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Inline editable text */}
                <textarea
                  rows={2}
                  value={seg.text}
                  onFocus={() => {
                    setSelectedId(seg.id);
                    setIsEditingText(true);
                  }}
                  onBlur={() => setIsEditingText(false)}
                  onChange={(e) => onUpdateSegment(seg.id, { text: e.target.value })}
                  aria-label={`Teks caption baris ${indexInAll + 1}`}
                  className={`w-full resize-none bg-transparent text-[13.5px] leading-snug rounded px-1.5 py-1 -mx-1.5 border border-transparent focus:border-[#FACC15]/50 focus:bg-[#0E1014] focus:outline-none transition-colors ${
                    isActive ? 'text-[#FFFFFF] font-medium' : 'text-[#D4D8DF]'
                  }`}
                />

                {/* Expanded tools for active / selected segment */}
                {(isSelected || isActive) && (
                  <div className="mt-2 pt-2 border-t border-[#222630] space-y-2">
                    {/* Timing + Split/Merge/Delete */}
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 font-mono tabular-nums text-[#8B929E]">
                        <label className="sr-only" htmlFor={`start-${seg.id}`}>
                          Waktu mulai baris {indexInAll + 1}
                        </label>
                        <input
                          id={`start-${seg.id}`}
                          type="number"
                          step="0.1"
                          min={0}
                          max={Math.max(0, seg.end - 0.2)}
                          value={seg.start}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(duration, Number(e.target.value) || 0));
                            onUpdateSegment(seg.id, {
                              start: Number(Math.min(val, seg.end - 0.2).toFixed(2)),
                            });
                          }}
                          className="w-14 bg-[#16191F] border border-[#262A33] rounded px-1.5 py-0.5 text-[#D4D8DF] focus:outline-none focus:border-[#FACC15]/60"
                        />
                        <span>→</span>
                        <label className="sr-only" htmlFor={`end-${seg.id}`}>
                          Waktu selesai baris {indexInAll + 1}
                        </label>
                        <input
                          id={`end-${seg.id}`}
                          type="number"
                          step="0.1"
                          min={seg.start + 0.2}
                          max={duration}
                          value={seg.end}
                          onChange={(e) => {
                            const val = Math.max(seg.start + 0.2, Math.min(duration, Number(e.target.value) || seg.end));
                            onUpdateSegment(seg.id, { end: Number(val.toFixed(2)) });
                          }}
                          className="w-14 bg-[#16191F] border border-[#262A33] rounded px-1.5 py-0.5 text-[#D4D8DF] focus:outline-none focus:border-[#FACC15]/60"
                        />
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSplitSegment(seg.id)}
                          disabled={wordTokens.length < 2}
                          title="Bagi baris jadi dua"
                          aria-label={`Bagi baris ${indexInAll + 1}`}
                          className="p-1.5 rounded hover:bg-[#232833] text-[#8B929E] hover:text-[#F4F5F7] disabled:opacity-35 cursor-pointer"
                        >
                          <Split className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMergeWithNext(seg.id)}
                          disabled={!canMergeNext}
                          title="Gabung dengan baris berikutnya"
                          aria-label={`Gabung baris ${indexInAll + 1} ke bawah`}
                          className="p-1.5 rounded hover:bg-[#232833] text-[#8B929E] hover:text-[#F4F5F7] disabled:opacity-35 cursor-pointer"
                        >
                          <Merge className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSegment(seg.id)}
                          title="Hapus baris"
                          aria-label={`Hapus baris ${indexInAll + 1}`}
                          className="p-1.5 rounded hover:bg-red-950/60 text-[#8B929E] hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};

export const TranscriptPanel = React.memo(TranscriptPanelComponent);
