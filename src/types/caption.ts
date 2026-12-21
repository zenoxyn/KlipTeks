export type DisplayMode = 'chunk-pop' | 'karaoke' | 'full-line';

export type CaptionFontFamily =
  | 'Noto Sans'
  | 'Liberation Sans'
  | 'DejaVu Sans'
  | 'JetBrains Mono';

export interface SpeakerProfile {
  id: string;
  name: string;
  color: string;
}

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface CaptionSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  speakerId: string;
  emphasisWords?: string[];
  words?: CaptionWord[];
}

export interface CaptionStyleConfig {
  presetId: string;
  displayMode: DisplayMode;
  fontFamily: CaptionFontFamily;
  fontSize: number; // In 1080x1920 reference pixels (typically 48–92)
  uppercase: boolean;
  primaryColor: string;
  highlightColor: string;
  outlineColor: string;
  outlineWidth: number; // Reference px (0–10)
  boxBackground: boolean;
  boxColor: string;
  boxOpacity: number; // 0–1
  yPercent: number; // Vertical center position (15–88%)
  wordsPerChunk: number; // 2–6 words when in chunk-pop mode
  showSpeakerLabel: boolean;
  popScale: number; // 1.0–1.2
}

export interface HookTitleConfig {
  enabled: boolean;
  text: string;
  subtext: string;
  yPercent: number; // Vertical center (10–32%)
  accentColor: string;
  fontSize: number; // Reference px (42–72)
}

export interface TrimRange {
  start: number;
  end: number;
  removeOutro: boolean;
  outroStart: number; // Timestamp where AutoClip outro starts (if detected/configured)
}

export interface CaptionPreset {
  id: string;
  name: string;
  description: string;
  config: Omit<CaptionStyleConfig, 'presetId'>;
}

export interface VideoProject {
  id: string;
  title: string;
  sourceUrl: string;
  sourceFilename: string;
  isDefaultClip: boolean;
  width: number;
  height: number;
  duration: number;
  trim: TrimRange;
  speakers: SpeakerProfile[];
  segments: CaptionSegment[];
  style: CaptionStyleConfig;
  hook: HookTitleConfig;
  updatedAt: number;
}
