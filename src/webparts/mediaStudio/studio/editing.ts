/**
 * Text-based editing model — Descript's signature feature.
 *
 * Descript edits video by editing a transcript: deleting words cuts the
 * underlying media. Here we model the same thing:
 *   - transcript = ordered words with [start, end] timestamps
 *   - "edit text" = mark words removed
 *   - playback = skip removed ranges (client-side, no re-encode needed for
 *     preview; server-side transcode via Azure Media Services is the
 *     production path for export — see DESCRIPT-ANALYSIS.md §5.3)
 */
import type { TranscriptWord } from './types';

export function formatTimecode(ms: number): string {
  if (!isFinite(ms) || ms < 0) {
    ms = 0;
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = minutes < 10 ? '0' + minutes : String(minutes);
  const ss = seconds < 10 ? '0' + seconds : String(seconds);
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Words that remain after deletions, as contiguous [start,end] keep-ranges. */
export function keptRanges(transcript: TranscriptWord[]): Array<{ start: number; end: number }> {
  const kept = transcript.filter((w) => !w.removed);
  if (kept.length === 0) {
    return [];
  }
  const ranges: Array<{ start: number; end: number }> = [];
  let current = { start: kept[0].start, end: kept[0].end };
  for (let i = 1; i < kept.length; i++) {
    const w = kept[i];
    // Merge words that are (nearly) contiguous — small gaps are silence.
    if (w.start - current.end <= 400) {
      current.end = Math.max(current.end, w.end);
    } else {
      ranges.push(current);
      current = { start: w.start, end: w.end };
    }
  }
  ranges.push(current);
  return ranges;
}

/** Total playable duration after edits. */
export function effectiveDuration(transcript: TranscriptWord[]): number {
  const ranges = keptRanges(transcript);
  return ranges.reduce((sum, r) => sum + (r.end - r.start), 0);
}

/**
 * Map a wall-clock playback position (ms from recording start) to a position
 * within the edited timeline (accounting for removed words). Returns undefined if
 * the position falls inside a removed range.
 */
export function mapPlaybackTime(
  transcript: TranscriptWord[],
  wallClockMs: number,
  direction: 'forward' | 'backward' = 'forward'
): number | undefined {
  const ranges = keptRanges(transcript);
  if (ranges.length === 0) {
    return undefined;
  }
  let offset = 0;
  for (const r of ranges) {
    const len = r.end - r.start;
    if (wallClockMs >= offset && wallClockMs < offset + len) {
      return r.start + (wallClockMs - offset);
    }
    offset += len;
  }
  // Beyond the last kept word: clamp to end of last range.
  if (wallClockMs >= offset) {
    const last = ranges[ranges.length - 1];
    return last.end;
  }
  return undefined;
}

/** The word active at a given edited-timeline position, if any. */
export function wordAt(transcript: TranscriptWord[], timelineMs: number): TranscriptWord | undefined {
  for (const w of transcript) {
    if (!w.removed && timelineMs >= w.start && timelineMs <= w.end) {
      return w;
    }
  }
  return undefined;
}

/**
 * Convert transcript edits into an export spec: a list of [start,end] media
 * ranges to keep. A server-side renderer (ffmpeg.wasm or Azure Media Services
 * Encoding) consumes this to produce the final cut.
 */
export function buildExportSpec(transcript: TranscriptWord[]): { keepRanges: Array<{ start: number; end: number }> } {
  return { keepRanges: keptRanges(transcript) };
}

/** Split a full transcript into sentences for display grouping. */
export function groupIntoSentences(transcript: TranscriptWord[]): TranscriptWord[][] {
  const sentences: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];
  for (const w of transcript) {
    current.push(w);
    if (/[.?!]$/.test(w.text)) {
      sentences.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    sentences.push(current);
  }
  return sentences;
}