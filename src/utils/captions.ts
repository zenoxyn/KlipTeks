import type {
  CaptionSegment,
  CaptionStyleConfig,
  CaptionWord,
  HookTitleConfig,
  SpeakerProfile,
  TrimRange,
} from '../types/caption';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

export function formatShortTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${hours.toString().padStart(2, '0')}:${mins
    .toString()
    .padStart(2, '0')}:${secs.toString().padStart(2, '0')},${ms
    .toString()
    .padStart(3, '0')}`;
}

export function formatAssTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const hours = Math.floor(totalCs / 360000);
  const mins = Math.floor((totalCs % 360000) / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${hours}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')}.${cs.toString().padStart(2, '0')}`;
}

/**
 * Converts #RRGGBB hex color and opacity (0..1, where 1 = fully opaque)
 * into ASS &HAABBGGRR format (where 00 = opaque, FF = transparent).
 */
export function hexToAssColor(hex: string, opacity = 1): string {
  const clean = hex.replace('#', '').trim();
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padStart(6, '0').slice(0, 6);
  const rr = normalized.slice(0, 2).toUpperCase();
  const gg = normalized.slice(2, 4).toUpperCase();
  const bb = normalized.slice(4, 6).toUpperCase();
  const alphaVal = Math.round((1 - clamp(opacity, 0, 1)) * 255);
  const aa = alphaVal.toString(16).toUpperCase().padStart(2, '0');
  return `&H${aa}${bb}${gg}${rr}`;
}

/**
 * Generates proportional word timestamps for a caption segment.
 * Longer words and punctuation receive slightly more duration for natural sync.
 */
export function tokenizeWords(
  text: string,
  start: number,
  end: number,
): CaptionWord[] {
  const rawTokens = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (rawTokens.length === 0) return [];
  const safeStart = Math.max(0, start);
  const safeEnd = Math.max(safeStart + 0.1, end);
  const duration = safeEnd - safeStart;

  const weights = rawTokens.map((tok) => {
    const cleanLen = tok.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, '').length;
    const base = Math.max(1.5, cleanLen);
    const pauseBonus = /[.!?]$/.test(tok) ? 1.8 : /[,;:]$/.test(tok) ? 0.9 : 0;
    return base + pauseBonus;
  });

  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  let cursor = safeStart;

  return rawTokens.map((tok, index) => {
    const slice = (weights[index] / totalWeight) * duration;
    const wStart = Number(cursor.toFixed(3));
    const wEnd =
      index === rawTokens.length - 1
        ? Number(safeEnd.toFixed(3))
        : Number((cursor + slice).toFixed(3));
    cursor += slice;
    return { text: tok, start: wStart, end: wEnd };
  });
}

export function getSegmentWords(segment: CaptionSegment): CaptionWord[] {
  if (segment.words && segment.words.length > 0) {
    return segment.words;
  }
  return tokenizeWords(segment.text, segment.start, segment.end);
}

export function findActiveSegment(
  segments: CaptionSegment[],
  currentTime: number,
): CaptionSegment | null {
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (currentTime >= seg.start && currentTime <= seg.end) {
      return seg;
    }
  }
  return null;
}

export interface ActiveChunkResult {
  words: CaptionWord[];
  activeWordIndex: number; // Relative to chunk (-1 if none)
  chunkIndex: number;
  totalChunks: number;
}

export function splitWordsIntoChunks(
  words: CaptionWord[],
  wordsPerChunk: number,
): CaptionWord[][] {
  const size = Math.max(1, Math.round(wordsPerChunk));
  const chunks: CaptionWord[][] = [];
  for (let i = 0; i < words.length; i += size) {
    const slice = words.slice(i, i + size);
    // Avoid a tiny 1-word trailing orphan when we already have a chunk
    if (slice.length === 1 && chunks.length > 0 && size >= 3) {
      chunks[chunks.length - 1] = [...chunks[chunks.length - 1], slice[0]];
    } else {
      chunks.push(slice);
    }
  }
  return chunks;
}

export function buildActiveCaptionChunk(
  segment: CaptionSegment,
  currentTime: number,
  displayMode: CaptionStyleConfig['displayMode'],
  wordsPerChunk: number,
): ActiveChunkResult | null {
  const allWords = getSegmentWords(segment);
  if (allWords.length === 0) return null;

  if (displayMode === 'full-line') {
    const activeIdx = allWords.findIndex(
      (w) => currentTime >= w.start && currentTime <= w.end,
    );
    return {
      words: allWords,
      activeWordIndex: activeIdx,
      chunkIndex: 0,
      totalChunks: 1,
    };
  }

  const chunks = splitWordsIntoChunks(allWords, wordsPerChunk);
  let targetChunkIdx = chunks.length - 1;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const cStart = chunk[0].start;
    const cEnd = chunk[chunk.length - 1].end;
    if (currentTime < cStart) {
      targetChunkIdx = i;
      break;
    }
    if (currentTime >= cStart && currentTime <= cEnd) {
      targetChunkIdx = i;
      break;
    }
  }

  const chosen = chunks[targetChunkIdx];
  const activeWordIndex = chosen.findIndex(
    (w) => currentTime >= w.start && currentTime <= w.end,
  );

  return {
    words: chosen,
    activeWordIndex,
    chunkIndex: targetChunkIdx,
    totalChunks: chunks.length,
  };
}

export function isWordEmphasized(
  wordText: string,
  emphasisWords?: string[],
): boolean {
  if (!emphasisWords || emphasisWords.length === 0) return false;
  const clean = wordText.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]/g, '');
  if (!clean) return false;
  return emphasisWords.some(
    (em) => em.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]/g, '') === clean,
  );
}

export function splitSegment(segment: CaptionSegment): [CaptionSegment, CaptionSegment] | null {
  const words = segment.text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const midWord = Math.ceil(words.length / 2);
  const firstText = words.slice(0, midWord).join(' ');
  const secondText = words.slice(midWord).join(' ');
  const ratio = midWord / words.length;
  const midTime = Number(
    (segment.start + (segment.end - segment.start) * ratio).toFixed(2),
  );
  const safeMid = clamp(midTime, segment.start + 0.1, segment.end - 0.1);

  return [
    {
      ...segment,
      id: `${segment.id}-a`,
      end: safeMid,
      text: firstText,
      words: tokenizeWords(firstText, segment.start, safeMid),
    },
    {
      ...segment,
      id: `${segment.id}-b`,
      start: safeMid,
      text: secondText,
      words: tokenizeWords(secondText, safeMid, segment.end),
    },
  ];
}

export function mergeSegments(
  first: CaptionSegment,
  second: CaptionSegment,
): CaptionSegment {
  const mergedText = `${first.text.trim()} ${second.text.trim()}`.trim();
  const start = Math.min(first.start, second.start);
  const end = Math.max(first.end, second.end);
  const emphasisSet = new Set([
    ...(first.emphasisWords ?? []),
    ...(second.emphasisWords ?? []),
  ]);
  return {
    id: first.id,
    start,
    end,
    text: mergedText,
    speakerId: first.speakerId,
    emphasisWords: Array.from(emphasisSet),
    words: tokenizeWords(mergedText, start, end),
  };
}

export function filterSegmentsForTrim(
  segments: CaptionSegment[],
  trim: TrimRange,
): CaptionSegment[] {
  const effectiveStart = Math.max(0, trim.start);
  const effectiveEnd = trim.end;
  return segments
    .filter((seg) => seg.end > effectiveStart && seg.start < effectiveEnd)
    .map((seg) => {
      const clippedStart = Math.max(0, seg.start - effectiveStart);
      const clippedEnd = Math.min(
        effectiveEnd - effectiveStart,
        seg.end - effectiveStart,
      );
      return {
        ...seg,
        start: Number(clippedStart.toFixed(3)),
        end: Number(Math.max(clippedStart + 0.08, clippedEnd).toFixed(3)),
        words: seg.words
          ? seg.words
              .map((w) => ({
                ...w,
                start: Number(Math.max(0, w.start - effectiveStart).toFixed(3)),
                end: Number(
                  Math.min(
                    effectiveEnd - effectiveStart,
                    Math.max(0, w.end - effectiveStart),
                  ).toFixed(3),
                ),
              }))
              .filter((w) => w.end > w.start)
          : tokenizeWords(seg.text, clippedStart, clippedEnd),
      };
    });
}

export function wrapTextLines(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function wrapWordLines(
  words: CaptionWord[],
  maxChars: number,
): Array<Array<{ word: CaptionWord; index: number }>> {
  const lines: Array<Array<{ word: CaptionWord; index: number }>> = [];
  let current: Array<{ word: CaptionWord; index: number }> = [];
  let currentLen = 0;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (current.length === 0) {
      current.push({ word, index: i });
      currentLen = word.text.length;
    } else if (currentLen + 1 + word.text.length <= maxChars) {
      current.push({ word, index: i });
      currentLen += 1 + word.text.length;
    } else {
      lines.push(current);
      current = [{ word, index: i }];
      currentLen = word.text.length;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

export function generateSrt(
  segments: CaptionSegment[],
  trim: TrimRange,
): string {
  const trimmed = filterSegmentsForTrim(segments, trim);
  return trimmed
    .map((seg, idx) => {
      return `${idx + 1}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(
        seg.end,
      )}\n${seg.text.trim()}\n`;
    })
    .join('\n');
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

export function generateAss(
  segments: CaptionSegment[],
  style: CaptionStyleConfig,
  hook: HookTitleConfig,
  speakers: SpeakerProfile[],
  trim: TrimRange,
  width = 1080,
  height = 1920,
): string {
  const speakerMap = new Map(speakers.map((s) => [s.id, s]));
  const scaleFactor = height / 1920;
  const fontSize = Math.round(style.fontSize * scaleFactor);
  const outline = style.boxBackground
    ? Math.max(8, Math.round(14 * scaleFactor))
    : Number((style.outlineWidth * scaleFactor).toFixed(1));
  const shadow = style.boxBackground ? 0 : Number((3 * scaleFactor).toFixed(1));
  const borderStyle = style.boxBackground ? 3 : 1;

  const primaryAss = hexToAssColor(style.primaryColor, 1);
  const highlightAss = hexToAssColor(style.highlightColor, 1);
  const outlineAss = style.boxBackground
    ? hexToAssColor(style.boxColor, style.boxOpacity)
    : hexToAssColor(style.outlineColor, 1);
  const backAss = hexToAssColor('#000000', style.boxBackground ? 0 : 0.6);

  const hookFontSize = Math.round(hook.fontSize * scaleFactor);
  const hookAccentAss = hexToAssColor(hook.accentColor, 1);
  const hookBgAss = hexToAssColor('#0B0C0E', 0.85);
  const speakerFontSize = Math.round(30 * scaleFactor);

  const header = `[Script Info]
Title: KlipTeks Studio Export
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709
PlayResX: ${width}
PlayResY: ${height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,${style.fontFamily},${fontSize},${primaryAss},${highlightAss},${outlineAss},${backAss},-1,0,0,0,100,100,0.5,0,${borderStyle},${outline},${shadow},5,70,70,40,1
Style: Speaker,${style.fontFamily},${speakerFontSize},${hexToAssColor('#FFFFFF', 0.95)},${primaryAss},${hexToAssColor('#0B0C0E', 0.85)},${backAss},-1,0,0,0,100,100,1.2,0,3,${Math.round(8 * scaleFactor)},0,5,70,70,40,1
Style: HookTitle,${style.fontFamily},${hookFontSize},${hexToAssColor('#0B0C0E', 1)},${primaryAss},${hookAccentAss},${hookBgAss},-1,0,0,0,100,100,0.4,0,3,${Math.round(16 * scaleFactor)},0,5,80,80,40,1
Style: HookSub,${style.fontFamily},${Math.round(32 * scaleFactor)},${hexToAssColor('#F4F5F7', 0.95)},${primaryAss},${hexToAssColor('#000000', 0.9)},${backAss},-1,0,0,0,100,100,0.4,0,1,${Math.round(4 * scaleFactor)},2,5,80,80,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  const trimmedDuration = Math.max(0.1, trim.end - trim.start);
  const centerX = Math.round(width / 2);
  const captionY = Math.round((clamp(style.yPercent, 15, 88) / 100) * height);

  if (hook.enabled && hook.text.trim()) {
    const hookY = Math.round((clamp(hook.yPercent, 10, 34) / 100) * height);
    const wrappedHook = wrapTextLines(hook.text.trim(), 24)
      .map((l) => escapeAssText(l))
      .join('\\N');
    lines.push(
      `Dialogue: 2,0:00:00.00,${formatAssTime(trimmedDuration)},HookTitle,,0,0,0,,{\\an5\\pos(${centerX},${hookY})}${wrappedHook}`,
    );
    if (hook.subtext.trim()) {
      const subOffset =
        wrapTextLines(hook.text.trim(), 24).length > 1
          ? Math.round(hookFontSize * 1.78)
          : Math.round(hookFontSize * 1.2);
      lines.push(
        `Dialogue: 2,0:00:00.00,${formatAssTime(trimmedDuration)},HookSub,,0,0,0,,{\\an5\\pos(${centerX},${hookY + subOffset})}${escapeAssText(hook.subtext.trim())}`,
      );
    }
  }

  const trimmedSegments = filterSegmentsForTrim(segments, trim);
  const popPct = Math.round(clamp(style.popScale, 1, 1.25) * 100);

  for (const seg of trimmedSegments) {
    const speaker = speakerMap.get(seg.speakerId);
    const speakerY = captionY - Math.round(fontSize * 1.35);

    if (style.showSpeakerLabel && speaker && speaker.name.trim()) {
      const spkColorAss = hexToAssColor(speaker.color, 1);
      lines.push(
        `Dialogue: 1,${formatAssTime(seg.start)},${formatAssTime(seg.end)},Speaker,,0,0,0,,{\\an5\\pos(${centerX},${speakerY})\\c${spkColorAss}}${escapeAssText(speaker.name.toUpperCase())}`,
      );
    }

    const words = getSegmentWords(seg);
    if (words.length === 0) continue;

    if (style.displayMode === 'full-line') {
      const wrappedLines = wrapWordLines(words, 30);
      for (let wi = 0; wi < words.length; wi++) {
        const w = words[wi];
        const wStart = w.start;
        const nextStart = wi < words.length - 1 ? words[wi + 1].start : w.end;
        const wEnd = Math.max(wStart + 0.02, Math.min(w.end, wi < words.length - 1 ? Math.max(wStart + 0.02, nextStart) : w.end));
        const body = wrappedLines
          .map((line) =>
            line
              .map(({ word: cw, index: ci }) => {
                const label = escapeAssText(
                  style.uppercase ? cw.text.toUpperCase() : cw.text,
                );
                if (ci === wi) {
                  return `{\\c${highlightAss}}${label}{\\c${primaryAss}}`;
                }
                return label;
              })
              .join(' '),
          )
          .join('\\N');
        lines.push(
          `Dialogue: 1,${formatAssTime(wStart)},${formatAssTime(wEnd)},Caption,,0,0,0,,{\\an5\\pos(${centerX},${captionY})}${body}`,
        );
        if (wi < words.length - 1 && nextStart - wEnd >= 0.02) {
          const plainBody = wrappedLines
            .map((line) =>
              line
                .map(({ word: cw }) =>
                  escapeAssText(style.uppercase ? cw.text.toUpperCase() : cw.text),
                )
                .join(' '),
            )
            .join('\\N');
          lines.push(
            `Dialogue: 1,${formatAssTime(wEnd)},${formatAssTime(nextStart)},Caption,,0,0,0,,{\\an5\\pos(${centerX},${captionY})}${plainBody}`,
          );
        }
      }
      continue;
    }

    const chunks = splitWordsIntoChunks(words, style.wordsPerChunk);

    for (const chunk of chunks) {
      const usePopScale = style.displayMode === 'chunk-pop' && popPct > 100;
      const formatChunkText = (activeIdx: number) =>
        chunk
          .map((cw, ci) => {
            const label = escapeAssText(
              style.uppercase ? cw.text.toUpperCase() : cw.text,
            );
            if (ci === activeIdx) {
              if (usePopScale) {
                return `{\\c${highlightAss}\\fscx92\\fscy92\\t(0,85,\\fscx${popPct}\\fscy${popPct})}${label}{\\c${primaryAss}\\fscx100\\fscy100}`;
              }
              return `{\\c${highlightAss}}${label}{\\c${primaryAss}}`;
            }
            return label;
          })
          .join(' ');

      // Only the word currently being spoken is highlighted; all other words stay normal primary color.
      for (let wi = 0; wi < chunk.length; wi++) {
        const w = chunk[wi];
        const wStart = w.start;
        const nextStart = wi < chunk.length - 1 ? chunk[wi + 1].start : w.end;
        const wEnd = Math.max(wStart + 0.02, Math.min(w.end, wi < chunk.length - 1 ? Math.max(wStart + 0.02, nextStart) : w.end));
        const chunkEnterTag =
          style.displayMode === 'chunk-pop' && !usePopScale && wi === 0
            ? '\\fscx86\\fscy86\\t(0,70,\\fscx104\\fscy104)\\t(70,120,\\fscx100\\fscy100)'
            : '';
        lines.push(
          `Dialogue: 1,${formatAssTime(wStart)},${formatAssTime(wEnd)},Caption,,0,0,0,,{\\an5\\pos(${centerX},${captionY})${chunkEnterTag}}${formatChunkText(wi)}`,
        );
        if (wi < chunk.length - 1 && nextStart - wEnd >= 0.02) {
          lines.push(
            `Dialogue: 1,${formatAssTime(wEnd)},${formatAssTime(nextStart)},Caption,,0,0,0,,{\\an5\\pos(${centerX},${captionY})}${formatChunkText(-1)}`,
          );
        }
      }
    }
  }

  return header + lines.join('\n') + '\n';
}

export function normalizeSpeakers(speakers: SpeakerProfile[]): SpeakerProfile[] {
  if (speakers.length > 0) return speakers;
  return [{ id: 'spk-1', name: 'Pembicara 1', color: '#FACC15' }];
}

const SPEAKER_PALETTE = ['#FACC15', '#38BDF8', '#34D399', '#FB923C', '#F472B6', '#A78BFA'];

export function renameSpeaker(
  speakers: SpeakerProfile[],
  speakerId: string,
  newName: string,
): SpeakerProfile[] {
  return speakers.map((sp) =>
    sp.id === speakerId ? { ...sp, name: newName } : sp,
  );
}

export function updateSpeakerColor(
  speakers: SpeakerProfile[],
  speakerId: string,
  color: string,
): SpeakerProfile[] {
  return speakers.map((sp) =>
    sp.id === speakerId ? { ...sp, color } : sp,
  );
}

export function addSpeaker(
  speakers: SpeakerProfile[],
  name?: string,
): { speakers: SpeakerProfile[]; created: SpeakerProfile } {
  const index = speakers.length + 1;
  const created: SpeakerProfile = {
    id: `spk-${Date.now()}-${index}`,
    name: (name || '').trim() || `Pembicara ${index}`,
    color: SPEAKER_PALETTE[(index - 1) % SPEAKER_PALETTE.length],
  };
  return { speakers: [...speakers, created], created };
}

export function removeSpeakerAndReassign(
  speakers: SpeakerProfile[],
  segments: CaptionSegment[],
  speakerId: string,
): { speakers: SpeakerProfile[]; segments: CaptionSegment[] } {
  if (speakers.length <= 1) {
    return { speakers, segments };
  }
  const remaining = speakers.filter((sp) => sp.id !== speakerId);
  if (remaining.length === speakers.length) {
    return { speakers, segments };
  }
  const fallbackId = remaining[0].id;
  return {
    speakers: remaining,
    segments: segments.map((seg) =>
      seg.speakerId === speakerId ? { ...seg, speakerId: fallbackId } : seg,
    ),
  };
}

export function recalculateAllWords(segments: CaptionSegment[]): CaptionSegment[] {
  return segments.map((seg) => ({
    ...seg,
    words: tokenizeWords(seg.text, seg.start, seg.end),
  }));
}

export interface FormatTranscriptOptions {
  includeTimestamps?: boolean;
  includeSpeakers?: boolean;
}

export function formatTranscriptText(
  segments: CaptionSegment[],
  speakers: SpeakerProfile[],
  options: FormatTranscriptOptions = {},
): string {
  const { includeTimestamps = false, includeSpeakers = false } = options;
  const speakerMap = new Map(speakers.map((s) => [s.id, s]));

  return segments
    .map((seg) => {
      const text = seg.text.trim();
      if (!text) return '';
      const parts: string[] = [];
      if (includeTimestamps) {
        parts.push(`[${formatTimestamp(seg.start)}]`);
      }
      if (includeSpeakers) {
        const spkName = speakerMap.get(seg.speakerId)?.name.trim();
        if (spkName) {
          parts.push(`${spkName}:`);
        }
      }
      parts.push(text);
      return parts.join(' ');
    })
    .filter(Boolean)
    .join('\n');
}

function parseTimecodeToSeconds(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

export interface ParsedTranscriptResult {
  segments: CaptionSegment[];
  speakers: SpeakerProfile[];
}

export function parsePastedTranscript(
  rawText: string,
  duration: number,
  existingSpeakers: SpeakerProfile[],
  startOffset = 0,
): ParsedTranscriptResult {
  const baseSpeakers = normalizeSpeakers(existingSpeakers);
  const nextSpeakers: SpeakerProfile[] = [...baseSpeakers];
  const findOrCreateSpeaker = (rawName: string): string => {
    const cleanName = rawName.trim();
    if (!cleanName) return nextSpeakers[0].id;
    const match = nextSpeakers.find(
      (s) => s.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (match) return match.id;
    const created: SpeakerProfile = {
      id: `spk-${Date.now()}-${nextSpeakers.length + 1}`,
      name: cleanName,
      color: SPEAKER_PALETTE[nextSpeakers.length % SPEAKER_PALETTE.length],
    };
    nextSpeakers.push(created);
    return created.id;
  };

  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { segments: [], speakers: baseSpeakers };
  }

  const maxDuration = Math.max(2, Number.isFinite(duration) ? duration : 60);
  const safeStartOffset = clamp(startOffset, 0, maxDuration);

  // 1) Detect SRT subtitle blocks first (contains "-->")
  if (/-->/.test(normalized)) {
    const blocks = normalized.split(/\n{2,}/);
    const srtSegments: CaptionSegment[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const lines = blocks[i]
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) continue;
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx === -1) continue;
      const [rawStart, rawEnd] = lines[timeIdx].split('-->').map((s) => s.trim());
      const startSec = parseTimecodeToSeconds(rawStart);
      const endSec = parseTimecodeToSeconds(rawEnd.split(/\s+/)[0] || '');
      if (startSec === null || endSec === null) continue;
      const bodyRaw = lines.slice(timeIdx + 1).join(' ').trim();
      if (!bodyRaw) continue;

      let speakerId = nextSpeakers[0].id;
      let text = bodyRaw;
      const spkMatch = bodyRaw.match(/^([A-Za-z0-9\u00C0-\u024F.\s\-_()]{1,32}):\s+(.+)$/);
      if (spkMatch && !/^https?$/i.test(spkMatch[1].trim())) {
        speakerId = findOrCreateSpeaker(spkMatch[1]);
        text = spkMatch[2].trim();
      }
      const start = Number((safeStartOffset + startSec).toFixed(2));
      const end = Number(Math.max(start + 0.3, safeStartOffset + endSec).toFixed(2));
      srtSegments.push({
        id: `seg-paste-${Date.now()}-${i}`,
        start,
        end,
        speakerId,
        text,
        emphasisWords: [],
        words: tokenizeWords(text, start, end),
      });
    }
    if (srtSegments.length > 0) {
      return { segments: srtSegments, speakers: nextSpeakers };
    }
  }

  // 2) Line-by-line parser: supports "[0:00] Host: teks", "0:00 - 0:04 teks", "Host: teks", and plain lines
  const rawLines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  interface DraftLine {
    text: string;
    speakerId: string;
    explicitStart: number | null;
    explicitEnd: number | null;
  }

  const drafts: DraftLine[] = [];
  for (const line of rawLines) {
    let rest = line;
    let explicitStart: number | null = null;
    let explicitEnd: number | null = null;

    const rangeMatch = rest.match(
      /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s*(?:-|–|—)\s*\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s+(.*)$/,
    );
    if (rangeMatch) {
      explicitStart = parseTimecodeToSeconds(rangeMatch[1]);
      explicitEnd = parseTimecodeToSeconds(rangeMatch[2]);
      rest = rangeMatch[3].trim();
    } else {
      const singleMatch = rest.match(
        /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s+(.*)$/,
      );
      if (singleMatch) {
        explicitStart = parseTimecodeToSeconds(singleMatch[1]);
        rest = singleMatch[2].trim();
      }
    }

    if (!rest) continue;

    let speakerId = nextSpeakers[0].id;
    const spkMatch = rest.match(/^([A-Za-z0-9\u00C0-\u024F.\s\-_()]{1,32}):\s+(.+)$/);
    if (spkMatch && !/^https?$/i.test(spkMatch[1].trim())) {
      speakerId = findOrCreateSpeaker(spkMatch[1]);
      rest = spkMatch[2].trim();
    }

    if (!rest) continue;
    drafts.push({ text: rest, speakerId, explicitStart, explicitEnd });
  }

  if (drafts.length === 0) {
    return { segments: [], speakers: nextSpeakers };
  }

  const hasExplicitTimes = drafts.some((d) => d.explicitStart !== null);
  const segments: CaptionSegment[] = [];

  if (hasExplicitTimes) {
    let cursor = safeStartOffset;
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      const start =
        d.explicitStart !== null
          ? Number(Math.max(0, safeStartOffset + d.explicitStart).toFixed(2))
          : Number(cursor.toFixed(2));
      let end: number;
      if (d.explicitEnd !== null && safeStartOffset + d.explicitEnd > start + 0.2) {
        end = Number((safeStartOffset + d.explicitEnd).toFixed(2));
      } else {
        const nextExplicit = drafts
          .slice(i + 1)
          .find((nd) => nd.explicitStart !== null);
        if (nextExplicit && safeStartOffset + nextExplicit.explicitStart! > start + 0.3) {
          end = Number((safeStartOffset + nextExplicit.explicitStart!).toFixed(2));
        } else {
          const estDur = clamp(d.text.split(/\s+/).length * 0.42, 1.2, 5.0);
          end = Number(Math.min(Math.max(maxDuration, start + estDur), start + estDur).toFixed(2));
        }
      }
      cursor = end;
      segments.push({
        id: `seg-paste-${Date.now()}-${i}`,
        start,
        end,
        speakerId: d.speakerId,
        text: d.text,
        emphasisWords: [],
        words: tokenizeWords(d.text, start, end),
      });
    }
    return { segments, speakers: nextSpeakers };
  }

  // Distribute plain lines proportionally across available video duration
  const spanStart = safeStartOffset;
  const remainingSpan = maxDuration - spanStart;
  const totalSpan =
    remainingSpan >= drafts.length * 0.8
      ? remainingSpan
      : Math.max(drafts.length * 2.2, remainingSpan);
  const weights = drafts.map((d) => Math.max(4, d.text.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  let cursor = spanStart;

  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const slice = (weights[i] / totalWeight) * totalSpan;
    const start = Number(cursor.toFixed(2));
    const end =
      i === drafts.length - 1
        ? Number(Math.max(start + 0.4, spanStart + totalSpan).toFixed(2))
        : Number(Math.max(start + 0.4, cursor + slice).toFixed(2));
    cursor = end;
    segments.push({
      id: `seg-paste-${Date.now()}-${i}`,
      start,
      end,
      speakerId: d.speakerId,
      text: d.text,
      emphasisWords: [],
      words: tokenizeWords(d.text, start, end),
    });
  }

  return { segments, speakers: nextSpeakers };
}
