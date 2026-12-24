import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addSpeaker,
  buildActiveCaptionChunk,
  filterSegmentsForTrim,
  formatAssTime,
  formatSrtTime,
  formatTimestamp,
  formatTranscriptText,
  generateAss,
  generateSrt,
  hexToAssColor,
  mergeSegments,
  parsePastedTranscript,
  removeSpeakerAndReassign,
  renameSpeaker,
  splitSegment,
  tokenizeWords,
  updateSpeakerColor,
  wrapTextLines,
} from './captions';
import { CAPTION_PRESETS } from '../data/presets';
import type { CaptionSegment, SpeakerProfile } from '../types/caption';

test('formatTimestamp, formatSrtTime, and formatAssTime format boundaries accurately', () => {
  assert.equal(formatTimestamp(0), '0:00.0');
  assert.equal(formatTimestamp(69.45), '1:09.4');
  assert.equal(formatSrtTime(65.25), '00:01:05,250');
  assert.equal(formatAssTime(65.25), '0:01:05.25');
});

test('hexToAssColor swaps RGB to BGR and inverts alpha correctly', () => {
  assert.equal(hexToAssColor('#FACC15', 1), '&H0015CCFA');
  assert.equal(hexToAssColor('#FFFFFF', 1), '&H00FFFFFF');
  assert.equal(hexToAssColor('#000000', 0), '&HFF000000');
  assert.equal(hexToAssColor('#000000', 0.5), '&H80000000');
});

test('tokenizeWords partitions total segment duration monotonically', () => {
  const words = tokenizeWords('Jadi dokter di Banyuwangi!', 10, 14);
  assert.equal(words.length, 4);
  assert.equal(words[0].start, 10);
  assert.equal(words[3].end, 14);
  for (let i = 1; i < words.length; i++) {
    assert.ok(words[i].start >= words[i - 1].start);
    assert.ok(words[i].end > words[i].start);
  }
});

test('buildActiveCaptionChunk selects the right chunk and active word without 1-word orphans', () => {
  const seg: CaptionSegment = {
    id: 's1',
    start: 0,
    end: 5,
    speakerId: 'spk-1',
    text: 'Aku nggak ngerti bahasane jadi pakai isyarat',
  };
  const chunkEarly = buildActiveCaptionChunk(seg, 0.2, 'chunk-pop', 3);
  assert.ok(chunkEarly);
  assert.equal(chunkEarly.words.length, 3);
  assert.equal(chunkEarly.activeWordIndex, 0);

  const chunkLate = buildActiveCaptionChunk(seg, 4.9, 'chunk-pop', 3);
  assert.ok(chunkLate);
  // 7 words with size 3 merges trailing 1-word orphan into chunk 2 (length 4)
  assert.equal(chunkLate.words.length, 4);
  assert.equal(chunkLate.chunkIndex, 1);
  assert.equal(chunkLate.activeWordIndex, 3);
});

test('splitSegment and mergeSegments round-trip text and preserve time bounds', () => {
  const original: CaptionSegment = {
    id: 's10',
    start: 2,
    end: 6,
    speakerId: 'host',
    text: 'Suku Osing dan bahasa Madura',
    emphasisWords: ['Osing'],
  };
  const split = splitSegment(original);
  assert.ok(split);
  const [a, b] = split;
  assert.equal(a.start, 2);
  assert.equal(b.end, 6);
  assert.equal(a.end, b.start);

  const merged = mergeSegments(a, b);
  assert.equal(merged.text, original.text);
  assert.equal(merged.start, 2);
  assert.equal(merged.end, 6);
});

test('filterSegmentsForTrim removes out-of-range outro cues and shifts start times', () => {
  const segs: CaptionSegment[] = [
    { id: '1', start: 0, end: 3, speakerId: 'a', text: 'Intro' },
    { id: '2', start: 10, end: 14, speakerId: 'a', text: 'Middle' },
    { id: '3', start: 69.5, end: 71.2, speakerId: 'a', text: 'Outro' },
  ];
  const filtered = filterSegmentsForTrim(segs, {
    start: 2,
    end: 69.4,
    removeOutro: true,
    outroStart: 69.5,
  });
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].start, 0);
  assert.equal(filtered[0].end, 1);
  assert.equal(filtered[1].start, 8);
});

test('wrapTextLines wraps cleanly without losing words', () => {
  const wrapped = wrapTextLines('Cerita dokter muda magang di Banyuwangi', 20);
  assert.ok(wrapped.length >= 2);
  assert.equal(wrapped.join(' '), 'Cerita dokter muda magang di Banyuwangi');
});

test('generateSrt and generateAss produce valid subtitle payloads with colors and hook', () => {
  const segs: CaptionSegment[] = [
    {
      id: '1',
      start: 0,
      end: 3,
      speakerId: 'host',
      text: 'Kamu pas di Puskesmas udah nge-feel jadi dokter?',
      emphasisWords: ['Puskesmas', 'dokter'],
    },
  ];
  const speakers: SpeakerProfile[] = [
    { id: 'host', name: 'Host', color: '#FACC15' },
  ];
  const preset = CAPTION_PRESETS.find((p) => p.id === 'viral-kuning')!;
  const trim = { start: 0, end: 69.45, removeOutro: true, outroStart: 69.52 };

  const srt = generateSrt(segs, trim);
  assert.match(srt, /00:00:00,000 --> 00:00:03,000/);
  assert.match(srt, /Puskesmas/);

  const ass = generateAss(
    segs,
    { presetId: preset.id, ...preset.config },
    {
      enabled: true,
      text: 'Dokter Muda di Banyuwangi',
      subtext: 'Kendala bahasa pasien',
      yPercent: 24,
      accentColor: '#FACC15',
      fontSize: 52,
    },
    speakers,
    trim,
    1080,
    1920,
  );
  assert.match(ass, /\[V4\+ Styles\]/);
  assert.match(ass, /PlayResX: 1080/);
  assert.match(ass, /PlayResY: 1920/);
  assert.match(ass, /&H0015CCFA/);
  assert.match(ass, /Dokter Muda di\\NBanyuwangi/);
  assert.match(ass, /Dialogue: 1,/);
});

test('speaker helpers rename, recolor, add, and reassign segments safely on delete', () => {
  const initial: SpeakerProfile[] = [
    { id: 'host', name: 'Host', color: '#FACC15' },
    { id: 'dokter', name: 'Dokter', color: '#38BDF8' },
  ];
  const segs: CaptionSegment[] = [
    { id: '1', start: 0, end: 2, speakerId: 'host', text: 'Halo' },
    { id: '2', start: 2, end: 4, speakerId: 'dokter', text: 'Hai' },
  ];

  const renamed = renameSpeaker(initial, 'dokter', 'dr. Budi');
  assert.equal(renamed[1].name, 'dr. Budi');

  const recolored = updateSpeakerColor(renamed, 'host', '#34D399');
  assert.equal(recolored[0].color, '#34D399');

  const added = addSpeaker(recolored, 'Co-host');
  assert.equal(added.speakers.length, 3);
  assert.equal(added.created.name, 'Co-host');

  const afterRemove = removeSpeakerAndReassign(added.speakers, segs, 'dokter');
  assert.equal(afterRemove.speakers.length, 2);
  assert.equal(afterRemove.segments[1].speakerId, 'host');

  // Never removes the last remaining speaker
  const oneLeft = removeSpeakerAndReassign([initial[0]], segs, 'host');
  assert.equal(oneLeft.speakers.length, 1);
});

test('only the currently spoken word is colored across chunk-pop, karaoke, and full-line ASS export', () => {
  const segs: CaptionSegment[] = [
    {
      id: '1',
      start: 0,
      end: 4,
      speakerId: 'host',
      text: 'Aku nggak ngerti bahasane',
      emphasisWords: ['bahasane'],
      words: [
        { text: 'Aku', start: 0, end: 0.9 },
        { text: 'nggak', start: 1.0, end: 1.9 },
        { text: 'ngerti', start: 2.0, end: 2.9 },
        { text: 'bahasane', start: 3.0, end: 4.0 },
      ],
    },
  ];

  // Silence gap between words returns -1 (all words stay normal white)
  const gapChunk = buildActiveCaptionChunk(segs[0], 0.95, 'chunk-pop', 4);
  assert.ok(gapChunk);
  assert.equal(gapChunk.activeWordIndex, -1);

  const speakers: SpeakerProfile[] = [{ id: 'host', name: 'Host', color: '#FACC15' }];
  const trim = { start: 0, end: 10, removeOutro: false, outroStart: 10 };
  const hook = { enabled: false, text: '', subtext: '', yPercent: 22, accentColor: '#FACC15', fontSize: 50 };

  const popupPreset = CAPTION_PRESETS.find((p) => p.id === 'popup-biru')!;
  const karaokePreset = CAPTION_PRESETS.find((p) => p.id === 'karaoke-hijau')!;
  const minimalPreset = CAPTION_PRESETS.find((p) => p.id === 'minimal-sinema')!;

  for (const preset of [popupPreset, karaokePreset, minimalPreset]) {
    const ass = generateAss(
      segs,
      { presetId: preset.id, ...preset.config, wordsPerChunk: 4, uppercase: false },
      hook,
      speakers,
      trim,
      1080,
      1920,
    );
    // No permanent karaoke fill tags
    assert.doesNotMatch(ass, /\\kf\d+/);
    const captionEvents = ass
      .split('\n')
      .filter((line) => line.startsWith('Dialogue: 1,') && line.includes(',Caption,'));
    const highlightAss = hexToAssColor(preset.config.highlightColor, 1);

    // Every single event colors at most ONE word (0 during gap, 1 when spoken)
    for (const ev of captionEvents) {
      const text = ev.split(',,')[1] || '';
      const highlightMatches = text.split(`\\c${highlightAss}`).length - 1;
      assert.ok(highlightMatches <= 1, `Expected <=1 highlighted word in ${preset.id}, got ${highlightMatches}: ${text}`);
    }
  }
});

test('popup-biru preset pops whole chunk on entry and only changes active word color to blue without per-word zoom', () => {
  const popupPreset = CAPTION_PRESETS.find((p) => p.id === 'popup-biru');
  assert.ok(popupPreset);
  assert.equal(popupPreset.config.highlightColor, '#3B82F6');
  assert.equal(popupPreset.config.uppercase, false);
  assert.equal(popupPreset.config.showSpeakerLabel, false);
  assert.equal(popupPreset.config.boxBackground, false);
  assert.equal(popupPreset.config.yPercent, 71);
  assert.equal(popupPreset.config.popScale, 1.0);

  const segs: CaptionSegment[] = [
    {
      id: '1',
      start: 0,
      end: 3,
      speakerId: 'host',
      text: 'Apakah suka keluar',
      words: [
        { text: 'Apakah', start: 0, end: 1.0 },
        { text: 'suka', start: 1.0, end: 2.0 },
        { text: 'keluar', start: 2.0, end: 3.0 },
      ],
    },
  ];
  const speakers: SpeakerProfile[] = [{ id: 'host', name: 'Host', color: '#FACC15' }];
  const trim = { start: 0, end: 10, removeOutro: false, outroStart: 10 };
  const hook = { enabled: false, text: '', subtext: '', yPercent: 22, accentColor: '#FACC15', fontSize: 50 };

  const ass = generateAss(
    segs,
    { presetId: popupPreset.id, ...popupPreset.config },
    hook,
    speakers,
    trim,
    1080,
    1920,
  );
  const events = ass
    .split('\n')
    .filter((line) => line.startsWith('Dialogue: 1,') && line.includes(',Caption,'));
  assert.equal(events.length, 3);
  // First event pops the whole chunk in on entry
  assert.match(events[0], /\\pos\(540,1363\)\\fscx86\\fscy86\\t\(0,70,\\fscx104\\fscy104\)\\t\(70,120,\\fscx100\\fscy100\)/);
  // Active word only changes color (#3B82F6 -> &H00F6823B), no per-word scale
  assert.match(events[0], /\{\\c&H00F6823B\}Apakah\{\\c&H00FFFFFF\}/);
  assert.doesNotMatch(events[0], /\\fscx114/);
  // Subsequent words stay steady at 100% and only swap color
  assert.doesNotMatch(events[1], /\\fscx/);
  assert.match(events[1], /\{\\c&H00F6823B\}suka\{\\c&H00FFFFFF\}/);
  assert.doesNotMatch(events[2], /\\fscx/);
  assert.match(events[2], /\{\\c&H00F6823B\}keluar\{\\c&H00FFFFFF\}/);
  assert.doesNotMatch(ass, /,Speaker,/);
});

test('formatTranscriptText formats plain, speaker-labeled, and timestamped transcripts cleanly', () => {
  const speakers: SpeakerProfile[] = [
    { id: 'host', name: 'Host', color: '#FACC15' },
    { id: 'dokter', name: 'dr. Budi', color: '#38BDF8' },
  ];
  const segs: CaptionSegment[] = [
    { id: '1', start: 0, end: 2.5, speakerId: 'host', text: 'Halo dok gimana kabarnya?' },
    { id: '2', start: 2.5, end: 5.0, speakerId: 'dokter', text: 'Alhamdulillah sehat mas.' },
  ];

  assert.equal(
    formatTranscriptText(segs, speakers),
    'Halo dok gimana kabarnya?\nAlhamdulillah sehat mas.',
  );
  assert.equal(
    formatTranscriptText(segs, speakers, { includeSpeakers: true }),
    'Host: Halo dok gimana kabarnya?\ndr. Budi: Alhamdulillah sehat mas.',
  );
  assert.equal(
    formatTranscriptText(segs, speakers, { includeTimestamps: true, includeSpeakers: true }),
    '[0:00.0] Host: Halo dok gimana kabarnya?\n[0:02.5] dr. Budi: Alhamdulillah sehat mas.',
  );
});

test('parsePastedTranscript handles plain lines, SRT blocks, and timestamped speaker lines', () => {
  const speakers: SpeakerProfile[] = [{ id: 'host', name: 'Host', color: '#FACC15' }];

  const plainRes = parsePastedTranscript(
    'Kalimat pertama pendek\nKalimat kedua jauh lebih panjang biar durasinya proporsional',
    20,
    speakers,
  );
  assert.equal(plainRes.segments.length, 2);
  assert.equal(plainRes.segments[0].start, 0);
  assert.equal(plainRes.segments[1].end, 20);
  assert.ok(
    plainRes.segments[1].end - plainRes.segments[1].start >
      plainRes.segments[0].end - plainRes.segments[0].start,
  );

  const tsRes = parsePastedTranscript(
    '[0:00.0] Host: Mulai podcast\n[0:04.5] Guest: Siap lanjut cerita',
    30,
    speakers,
  );
  assert.equal(tsRes.segments.length, 2);
  assert.equal(tsRes.speakers.length, 2);
  assert.equal(tsRes.speakers[1].name, 'Guest');
  assert.equal(tsRes.segments[0].start, 0);
  assert.equal(tsRes.segments[0].end, 4.5);
  assert.equal(tsRes.segments[1].start, 4.5);
  assert.equal(tsRes.segments[1].speakerId, tsRes.speakers[1].id);

  const srtRes = parsePastedTranscript(
    '1\n00:00:01,000 --> 00:00:03,500\nHost: Tes SRT pertama\n\n2\n00:00:04,000 --> 00:00:06,200\nBaris kedua SRT',
    30,
    speakers,
  );
  assert.equal(srtRes.segments.length, 2);
  assert.equal(srtRes.segments[0].start, 1);
  assert.equal(srtRes.segments[0].end, 3.5);
  assert.equal(srtRes.segments[0].text, 'Tes SRT pertama');
  assert.equal(srtRes.segments[1].start, 4);
  assert.equal(srtRes.segments[1].end, 6.2);

  const spkOnlyRes = parsePastedTranscript(
    'Dr. Andi (Host): Halo semuanya!\nTamu 1: Siap ngobrol santai.',
    12,
    speakers,
  );
  assert.equal(spkOnlyRes.segments.length, 2);
  assert.equal(spkOnlyRes.segments[0].text, 'Halo semuanya!');
  assert.equal(spkOnlyRes.speakers.find((s) => s.id === spkOnlyRes.segments[0].speakerId)?.name, 'Dr. Andi (Host)');
  assert.equal(spkOnlyRes.speakers.find((s) => s.id === spkOnlyRes.segments[1].speakerId)?.name, 'Tamu 1');
});

test('generateAss preserves fractional outlineWidth values below 1px', () => {
  const popupPreset = CAPTION_PRESETS.find((p) => p.id === 'popup-biru')!;
  const ass1080 = generateAss(
    [{ id: '1', start: 0, end: 2, speakerId: 'host', text: 'Tes tipis' }],
    { presetId: popupPreset.id, ...popupPreset.config, outlineWidth: 0.4 },
    { enabled: false, text: '', subtext: '', yPercent: 22, accentColor: '#FACC15', fontSize: 50 },
    [{ id: 'host', name: 'Host', color: '#FACC15' }],
    { start: 0, end: 5, removeOutro: false, outroStart: 5 },
    1080,
    1920,
  );
  assert.match(ass1080, /^Style: Caption,.*,1,0\.4,3,5,/m);

  const ass720 = generateAss(
    [{ id: '1', start: 0, end: 2, speakerId: 'host', text: 'Tes tipis' }],
    { presetId: popupPreset.id, ...popupPreset.config, outlineWidth: 0.2 },
    { enabled: false, text: '', subtext: '', yPercent: 22, accentColor: '#FACC15', fontSize: 50 },
    [{ id: 'host', name: 'Host', color: '#FACC15' }],
    { start: 0, end: 5, removeOutro: false, outroStart: 5 },
    720,
    1280,
  );
  assert.match(ass720, /^Style: Caption,.*,1,0\.13,2,5,/m);
});

