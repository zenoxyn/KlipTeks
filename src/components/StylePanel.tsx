import React, { useState } from 'react';
import { Pipette, RotateCcw, Scissors, Sliders, Type } from 'lucide-react';
import {
  CAPTION_FONTS,
  CAPTION_PRESETS,
  HIGHLIGHT_SWATCHES,
} from '../data/presets';
import type {
  CaptionFontFamily,
  CaptionStyleConfig,
  DisplayMode,
  HookTitleConfig,
  TrimRange,
} from '../types/caption';
import { formatTimestamp } from '../utils/captions';

interface StylePanelProps {
  styleConfig: CaptionStyleConfig;
  hook: HookTitleConfig;
  trim: TrimRange;
  duration: number;
  isDefaultClip: boolean;
  onApplyPreset: (presetId: string) => void;
  onUpdateStyle: (patch: Partial<CaptionStyleConfig>) => void;
  onUpdateHook: (patch: Partial<HookTitleConfig>) => void;
  onUpdateTrim: (patch: Partial<TrimRange>) => void;
  onResetProject: () => void;
}

type InspectorTab = 'gaya' | 'hook';

const StylePanelComponent: React.FC<StylePanelProps> = ({
  styleConfig,
  hook,
  trim,
  duration,
  isDefaultClip,
  onApplyPreset,
  onUpdateStyle,
  onUpdateHook,
  onUpdateTrim,
  onResetProject,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('gaya');

  const displayModes: Array<{ id: DisplayMode; label: string }> = [
    { id: 'chunk-pop', label: 'Per Frasa' },
    { id: 'karaoke', label: 'Karaoke' },
    { id: 'full-line', label: 'Kalimat' },
  ];

  return (
    <aside
      aria-label="Pengaturan gaya caption, judul hook, dan potong durasi"
      className="flex flex-col h-full w-full bg-[#101216] lg:border-l border-[#20232A] overflow-hidden"
    >
      {/* Tab switcher */}
      <div className="p-3 border-b border-[#20232A] shrink-0">
        <div
          role="tablist"
          aria-label="Panel pengaturan"
          className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#16191F]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'gaya'}
            onClick={() => setActiveTab('gaya')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'gaya'
                ? 'bg-[#252A34] text-[#F4F5F7]'
                : 'text-[#8B929E] hover:text-[#D4D8DF]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Gaya Caption</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'hook'}
            onClick={() => setActiveTab('hook')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'hook'
                ? 'bg-[#252A34] text-[#F4F5F7]'
                : 'text-[#8B929E] hover:text-[#D4D8DF]'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>Hook & Potong</span>
          </button>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {activeTab === 'gaya' ? (
          <>
            {/* Presets */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#D4D8DF]">Preset Gaya Reels</h3>
                <button
                  type="button"
                  onClick={onResetProject}
                  className="inline-flex items-center gap-1 text-[11px] text-[#8B929E] hover:text-[#FACC15] transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {CAPTION_PRESETS.map((preset) => {
                  const selected = styleConfig.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyPreset(preset.id)}
                      aria-pressed={selected}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                        selected
                          ? 'bg-[#191D24] border-[#FACC15] text-[#F4F5F7]'
                          : 'bg-[#14171D] border-[#222630] hover:border-[#343946] text-[#D4D8DF]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{preset.name}</div>
                        <div className="text-[11px] text-[#8B929E] truncate mt-0.5">
                          {preset.description}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 px-2 py-1 rounded text-[11px] font-extrabold tracking-tight ${
                          preset.config.uppercase ? 'uppercase' : ''
                        }`}
                        style={{
                          backgroundColor: preset.config.boxBackground
                            ? preset.config.boxColor
                            : '#090A0C',
                          color: preset.config.primaryColor,
                        }}
                      >
                        Aa{' '}
                        <span style={{ color: preset.config.highlightColor }}>
                          Pop
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Display mode */}
            <div className="space-y-2.5 pt-4 border-t border-[#1E222A]">
              <h3 className="text-xs font-semibold text-[#D4D8DF]">Animasi Tampil</h3>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#16191F]">
                {displayModes.map((m) => {
                  const active = styleConfig.displayMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateStyle({ displayMode: m.id })}
                      aria-pressed={active}
                      className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#FACC15] text-[#0B0C0E] font-semibold'
                          : 'text-[#8B929E] hover:text-[#F4F5F7]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Highlight Color Swatches */}
            <div className="space-y-2.5 pt-4 border-t border-[#1E222A]">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#D4D8DF]">Warna Sorotan</h3>
                <span className="font-mono text-[11px] text-[#8B929E] uppercase">
                  {styleConfig.highlightColor}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {HIGHLIGHT_SWATCHES.map((swatch) => {
                  const active =
                    styleConfig.highlightColor.toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => onUpdateStyle({ highlightColor: swatch.hex })}
                      aria-label={`Pilih warna sorotan ${swatch.name}`}
                      aria-pressed={active}
                      className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer ${
                        active
                          ? 'border-white scale-110'
                          : 'border-[#2B303C] hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  );
                })}
                <label
                  className="relative w-7 h-7 rounded-full border border-[#3A404E] hover:border-[#FACC15] overflow-hidden cursor-pointer flex items-center justify-center bg-[#181B22] text-[#A3AAB5] hover:text-[#FACC15] transition-colors"
                  title="Pilih warna kustom"
                >
                  <Pipette className="w-3.5 h-3.5 pointer-events-none" />
                  <span className="sr-only">Warna sorotan kustom</span>
                  <input
                    type="color"
                    value={styleConfig.highlightColor}
                    onChange={(e) => onUpdateStyle({ highlightColor: e.target.value })}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                </label>
              </div>
            </div>

            {/* Typography & Positioning sliders */}
            <div className="space-y-4 pt-4 border-t border-[#1E222A]">
              <h3 className="text-xs font-semibold text-[#D4D8DF]">Tipografi & Posisi</h3>

              <div className="space-y-1.5">
                <label
                  htmlFor="caption-font-select"
                  className="block text-xs text-[#8B929E]"
                >
                  Jenis Huruf
                </label>
                <select
                  id="caption-font-select"
                  value={styleConfig.fontFamily}
                  onChange={(e) =>
                    onUpdateStyle({ fontFamily: e.target.value as CaptionFontFamily })
                  }
                  className="w-full h-9 px-2.5 text-xs rounded-md bg-[#16191F] border border-[#262A33] text-[#F4F5F7] focus:outline-none focus:border-[#FACC15]/70 cursor-pointer"
                >
                  {CAPTION_FONTS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="font-size-slider" className="text-[#8B929E]">
                    Ukuran Teks
                  </label>
                  <span className="font-mono tabular-nums text-[#D4D8DF]">
                    {styleConfig.fontSize}px
                  </span>
                </div>
                <input
                  id="font-size-slider"
                  type="range"
                  min={44}
                  max={88}
                  value={styleConfig.fontSize}
                  onChange={(e) =>
                    onUpdateStyle({ fontSize: Number(e.target.value) })
                  }
                  className="w-full studio-slider"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="y-pos-slider" className="text-[#8B929E]">
                    Posisi Vertikal
                  </label>
                  <span className="font-mono tabular-nums text-[#D4D8DF]">
                    {styleConfig.yPercent}%
                  </span>
                </div>
                <input
                  id="y-pos-slider"
                  type="range"
                  min={18}
                  max={86}
                  value={styleConfig.yPercent}
                  onChange={(e) =>
                    onUpdateStyle({ yPercent: Number(e.target.value) })
                  }
                  className="w-full studio-slider"
                />
              </div>

              {styleConfig.displayMode !== 'full-line' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="words-chunk-slider" className="text-[#8B929E]">
                      Kata per Tampilan
                    </label>
                    <span className="font-mono tabular-nums text-[#D4D8DF]">
                      {styleConfig.wordsPerChunk} kata
                    </span>
                  </div>
                  <input
                    id="words-chunk-slider"
                    type="range"
                    min={2}
                    max={6}
                    value={styleConfig.wordsPerChunk}
                    onChange={(e) =>
                      onUpdateStyle({ wordsPerChunk: Number(e.target.value) })
                    }
                    className="w-full studio-slider"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="outline-slider" className="text-[#8B929E]">
                    Tebal Garis Tepi
                  </label>
                  <span className="font-mono tabular-nums text-[#D4D8DF]">
                    {Number(styleConfig.outlineWidth.toFixed(1))}px
                  </span>
                </div>
                <input
                  id="outline-slider"
                  type="range"
                  min={0}
                  max={10}
                  step={0.1}
                  value={styleConfig.outlineWidth}
                  onChange={(e) =>
                    onUpdateStyle({ outlineWidth: Number(Number(e.target.value).toFixed(1)) })
                  }
                  className="w-full studio-slider"
                />
              </div>
            </div>

            {/* Toggles */}
            <div className="space-y-2.5 pt-4 border-t border-[#1E222A]">
              <h3 className="text-xs font-semibold text-[#D4D8DF]">Opsi Tampilan</h3>

              <label className="flex items-center justify-between py-1.5 text-xs text-[#D4D8DF] cursor-pointer">
                <span>Huruf Kapital Semua</span>
                <input
                  type="checkbox"
                  checked={styleConfig.uppercase}
                  onChange={(e) => onUpdateStyle({ uppercase: e.target.checked })}
                  className="w-4 h-4 accent-[#FACC15] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between py-1.5 text-xs text-[#D4D8DF] cursor-pointer">
                <span>Tampilkan Nama Pembicara</span>
                <input
                  type="checkbox"
                  checked={styleConfig.showSpeakerLabel}
                  onChange={(e) =>
                    onUpdateStyle({ showSpeakerLabel: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#FACC15] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between py-1.5 text-xs text-[#D4D8DF] cursor-pointer">
                <span>Latar Kotak Gelap</span>
                <input
                  type="checkbox"
                  checked={styleConfig.boxBackground}
                  onChange={(e) =>
                    onUpdateStyle({ boxBackground: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#FACC15] cursor-pointer"
                />
              </label>
            </div>
          </>
        ) : (
          <>
            {/* Top Hook Headline */}
            <div className="space-y-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#D4D8DF]">
                  Judul Hook Atas
                </h3>
                <label className="inline-flex items-center gap-2 text-xs text-[#A3AAB5] cursor-pointer">
                  <span>{hook.enabled ? 'Aktif' : 'Nonaktif'}</span>
                  <input
                    type="checkbox"
                    checked={hook.enabled}
                    onChange={(e) => onUpdateHook({ enabled: e.target.checked })}
                    className="w-4 h-4 accent-[#FACC15] cursor-pointer"
                  />
                </label>
              </div>

              <div className={hook.enabled ? 'space-y-3' : 'space-y-3 opacity-45 pointer-events-none'}>
                <div className="space-y-1">
                  <label htmlFor="hook-text-input" className="block text-xs text-[#8B929E]">
                    Teks Utama Hook
                  </label>
                  <textarea
                    id="hook-text-input"
                    rows={2}
                    value={hook.text}
                    onChange={(e) => onUpdateHook({ text: e.target.value })}
                    placeholder="Contoh: Dokter Muda Ini Bingung Bahasa Pasien!"
                    className="w-full resize-none rounded-md bg-[#16191F] border border-[#262A33] px-2.5 py-2 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FACC15]/70"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="hook-sub-input" className="block text-xs text-[#8B929E]">
                    Subjudul (opsional)
                  </label>
                  <input
                    id="hook-sub-input"
                    type="text"
                    value={hook.subtext}
                    onChange={(e) => onUpdateHook({ subtext: e.target.value })}
                    placeholder="Pengalaman di Puskesmas Banyuwangi"
                    className="w-full h-9 rounded-md bg-[#16191F] border border-[#262A33] px-2.5 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FACC15]/70"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="hook-y-slider" className="text-[#8B929E]">
                      Posisi Hook Atas
                    </label>
                    <span className="font-mono tabular-nums text-[#D4D8DF]">
                      {hook.yPercent}%
                    </span>
                  </div>
                  <input
                    id="hook-y-slider"
                    type="range"
                    min={12}
                    max={34}
                    value={hook.yPercent}
                    onChange={(e) =>
                      onUpdateHook({ yPercent: Number(e.target.value) })
                    }
                    className="w-full studio-slider"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="hook-size-slider" className="text-[#8B929E]">
                      Ukuran Judul
                    </label>
                    <span className="font-mono tabular-nums text-[#D4D8DF]">
                      {hook.fontSize}px
                    </span>
                  </div>
                  <input
                    id="hook-size-slider"
                    type="range"
                    min={38}
                    max={64}
                    value={hook.fontSize}
                    onChange={(e) =>
                      onUpdateHook({ fontSize: Number(e.target.value) })
                    }
                    className="w-full studio-slider"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs text-[#8B929E]">Warna Latar Hook</span>
                  <div className="flex items-center gap-2">
                    {HIGHLIGHT_SWATCHES.slice(0, 5).map((swatch) => {
                      const active =
                        hook.accentColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          onClick={() => onUpdateHook({ accentColor: swatch.hex })}
                          aria-label={`Warna latar hook ${swatch.name}`}
                          className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                            active ? 'border-white scale-110' : 'border-[#2B303C]'
                          }`}
                          style={{ backgroundColor: swatch.hex }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Trim / Cut Outro */}
            <div className="space-y-3.5 pt-5 border-t border-[#1E222A]">
              <div className="flex items-center gap-2">
                <Scissors className="w-3.5 h-3.5 text-[#FACC15]" />
                <h3 className="text-xs font-semibold text-[#D4D8DF]">
                  Potong Durasi & Outro
                </h3>
              </div>

              {isDefaultClip && (
                <label className="flex items-start justify-between gap-3 p-3 rounded-lg bg-[#16191F] border border-[#252A34] cursor-pointer">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[#F4F5F7]">
                      Buang outro AutoClip
                    </div>
                    <p className="text-[11px] text-[#8B929E] leading-relaxed">
                      Otomatis memotong logo penutup di akhir video mulai{' '}
                      <span className="font-mono text-[#D4D8DF]">
                        {formatTimestamp(trim.outroStart)}
                      </span>
                      .
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={trim.removeOutro}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      onUpdateTrim({
                        removeOutro: checked,
                        end: checked ? trim.outroStart : Number(duration.toFixed(2)),
                      });
                    }}
                    className="w-4 h-4 mt-0.5 accent-[#FACC15] shrink-0 cursor-pointer"
                  />
                </label>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="trim-start-input" className="block text-xs text-[#8B929E]">
                    Mulai (detik)
                  </label>
                  <input
                    id="trim-start-input"
                    type="number"
                    step="0.1"
                    min={0}
                    max={Math.max(0, trim.end - 1)}
                    value={trim.start}
                    onChange={(e) => {
                      const val = Math.max(
                        0,
                        Math.min(trim.end - 1, Number(e.target.value) || 0),
                      );
                      onUpdateTrim({ start: Number(val.toFixed(2)) });
                    }}
                    className="w-full h-9 px-2.5 font-mono text-xs tabular-nums rounded-md bg-[#16191F] border border-[#262A33] text-[#F4F5F7] focus:outline-none focus:border-[#FACC15]/70"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="trim-end-input" className="block text-xs text-[#8B929E]">
                    Akhir (detik)
                  </label>
                  <input
                    id="trim-end-input"
                    type="number"
                    step="0.1"
                    min={trim.start + 1}
                    max={Number(duration.toFixed(2))}
                    value={trim.end}
                    onChange={(e) => {
                      const val = Math.max(
                        trim.start + 1,
                        Math.min(duration, Number(e.target.value) || duration),
                      );
                      onUpdateTrim({
                        end: Number(val.toFixed(2)),
                        removeOutro: val < duration - 0.3,
                      });
                    }}
                    className="w-full h-9 px-2.5 font-mono text-xs tabular-nums rounded-md bg-[#16191F] border border-[#262A33] text-[#F4F5F7] focus:outline-none focus:border-[#FACC15]/70"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-[#8B929E] pt-1">
                <span>Durasi video akhir</span>
                <span className="font-mono tabular-nums text-[#FACC15] font-medium">
                  {formatTimestamp(Math.max(0, trim.end - trim.start))}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};

export const StylePanel = React.memo(StylePanelComponent);
