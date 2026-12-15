/**
 * Types for the MediaStudio web part — a browser-side recreation of Descript's
 * capture + text-based editing layer (see DESCRIPT-ANALYSIS.md).
 */

export interface CursorEvent {
  /** Milliseconds since recording start */
  t: number;
  type: 'move' | 'click' | 'dblclick' | 'keydown';
  x: number;
  y: number;
  /** For click events: 'left' | 'right' */
  button?: string;
  /** For keydown events */
  key?: string;
}

export interface CursorTrack {
  /** Source viewport the events were recorded against */
  width: number;
  height: number;
  events: CursorEvent[];
}

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
  speaker?: string;
  /** true if the user deleted this word via text-based editing */
  removed?: boolean;
}

export interface RecordingSegment {
  /** Blob URL of the captured chunk */
  url: string;
  durationMs: number;
  sizeBytes: number;
  createdAt: number;
  cursorTrack?: CursorTrack;
  transcript?: TranscriptWord[];
}

export interface Project {
  id: string;
  name: string;
  segments: RecordingSegment[];
  createdAt: number;
  updatedAt: number;
}

export type CaptureState = 'idle' | 'requesting' | 'recording' | 'paused' | 'stopped';

/**
 * Capture failure. A real Error subclass so it satisfies the lint rule
 * `no-throw-literal`, while keeping the DOMException-style `name` property
 * that callers branch on ('NotAllowedError' = user denied the picker,
 * 'AbortError' = cancelled, 'NotSupportedError' = environment lacks capture).
 *
 * Note: extends Error under an ES5 target breaks instanceof, but callers only
 * read `.name`/`.message`, so no prototype fixup is needed.
 */
export class CaptureError extends Error {
  public constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

export interface CaptureResult {
  blob: Blob;
  durationMs: number;
  cursorTrack: CursorTrack;
  mimeType: string;
}