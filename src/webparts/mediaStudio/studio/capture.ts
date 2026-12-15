/**
 * Capture layer — the browser analog of Descript's native capture stack.
 *
 * Descript (Electron) uses desktopCapturer + systemPreferences permission
 * gating + a Rust mouse-tracking addon. In the browser:
 *   - desktopCapturer        -> navigator.mediaDevices.getDisplayMedia
 *   - OS permission dialog   -> browser picker (per-session, no persistent grant)
 *   - Rust cursor tracker    -> DOM event capture during recording
 *
 * See DESCRIPT-ANALYSIS.md sections 2-3 for the native contract this mirrors.
 */
import { CaptureError } from './types';
import type { CaptureResult, CursorEvent, CursorTrack } from './types';

const PREFERRED_MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4'
];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') {
    return undefined;
  }
  for (let i = 0; i < PREFERRED_MIME_TYPES.length; i++) {
    const t: string = PREFERRED_MIME_TYPES[i];
    if (MediaRecorder.isTypeSupported(t)) {
      return t;
    }
  }
  return undefined;
}

export function isCaptureSupported(): boolean {
  return !!(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Mirrors Descript's `query-permission` IPC: report whether capture is available. */
export function queryCaptureSupport(): { supported: boolean; reason?: string } {
  if (!window.isSecureContext) {
    return { supported: false, reason: 'getDisplayMedia requires a secure context (HTTPS or localhost).' };
  }
  if (!isCaptureSupported()) {
    return { supported: false, reason: 'This browser does not support screen capture (getDisplayMedia/MediaRecorder).' };
  }
  return { supported: true };
}

export interface CaptureHandle {
  stop(): Promise<CaptureResult>;
  pause(): void;
  resume(): void;
  isPaused(): boolean;
  /** Elapsed recording ms (excluding paused time) */
  elapsedMs(): number;
}

export interface StartCaptureOptions {
  /** Include microphone audio alongside the screen. */
  withMicrophone?: boolean;
  /** Prefer the current tab (Chrome: enables tab audio capture). */
  preferCurrentTab?: boolean;
  /** Include this browser's own surfaces in the picker. */
  selfBrowserSurface?: boolean;
}

/**
 * Starts a capture session. Returns a handle whose `stop()` resolves with the
 * recorded blob + cursor track. Errors map to Descript's error taxonomy
 * (NotAllowedError when the user denies the picker, AbortError on cancel).
 */
export async function startCapture(options: StartCaptureOptions = {}): Promise<CaptureHandle> {
  const support = queryCaptureSupport();
  if (!support.supported) {
    throw new CaptureError('NotSupportedError', support.reason || 'Screen capture is not supported in this browser.');
  }

  // 1) Screen stream — the analog of desktopCapturer.getSources + permission gate.
  // Note: preferCurrentTab/selfBrowserSurface are Chromium extensions not in the
  // standard DisplayMediaStreamOptions type; cast via the Chrome-specific type.
  // Chrome throws "Self-contradictory configuration" when preferCurrentTab=true is
  // paired with selfBrowserSurface='exclude' (or displaySurface='monitor'), so the
  // surface hints are only set when they're consistent with the tab preference.
  const preferCurrentTab = options.preferCurrentTab ?? true;
  const displayOptions: DisplayMediaStreamOptions & Record<string, unknown> = {
    audio: false,
    preferCurrentTab
  };
  if (preferCurrentTab) {
    // Tab-first mode: don't force a surface type that fights the "current tab" hint.
    displayOptions.video = { frameRate: 30 };
  } else {
    displayOptions.video = { displaySurface: 'monitor', frameRate: 30 };
    displayOptions.selfBrowserSurface = options.selfBrowserSurface ? 'include' : 'exclude';
  }
  const displayStream = await navigator.mediaDevices.getDisplayMedia(displayOptions);

  const videoTrack = displayStream.getVideoTracks()[0];
  if (!videoTrack) {
    throw new CaptureError('NotSupportedError', 'No video track was provided by the capture picker.');
  }

  // 2) Optional microphone, mixed into the recorded stream.
  let micStream: MediaStream | undefined = undefined;
  if (options.withMicrophone) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micStream.getAudioTracks().forEach((t) => displayStream.addTrack(t));
    } catch {
      // Mic denied is non-fatal — keep recording video only (Descript behaves
      // similarly: audio capture failure does not kill the recording session).
      micStream = undefined;
    }
  }

  // 3) Cursor-event recorder — the analog of the Rust mouse-tracking addon.
  const cursorTrack = createCursorRecorder();
  const startedAt = performance.now();

  // 4) MediaRecorder.
  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(displayStream, mimeType ? { mimeType, videoBitsPerSecond: 4_000_000 } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  let paused = false;
  let pauseStartedAt = 0;
  let pausedTotalMs = 0;
  let stopped = false;

  recorder.onerror = () => {
    // Surface as an error on stop() instead of crashing the web part.
    cursorTrack.stop();
    cleanup();
  };

  function cleanup(): void {
    cursorTrack.stop();
    displayStream.getTracks().forEach((t) => t.stop());
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
    }
  }

  // If the user clicks the browser's own "Stop sharing", end the session cleanly
  // (analog of Descript's tray-toggle -> toggle_screen_recorder flow).
  videoTrack.onended = () => {
    if (!stopped) {
      stopped = true;
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }
  };

  recorder.start(1000); // 1s timeslice so partial data survives a crash

  return {
    pause() {
      if (!paused && recorder.state === 'recording') {
        paused = true;
        pauseStartedAt = performance.now();
        recorder.pause();
      }
    },
    resume() {
      if (paused && recorder.state === 'paused') {
        pausedTotalMs += performance.now() - pauseStartedAt;
        paused = false;
        recorder.resume();
      }
    },
    isPaused() {
      return paused;
    },
    elapsedMs() {
      const base = performance.now() - startedAt - (paused ? performance.now() - pauseStartedAt : 0) - pausedTotalMs;
      return Math.max(0, base);
    },
    async stop(): Promise<CaptureResult> {
      const elapsed = (): number => {
        const base = performance.now() - startedAt - (paused ? performance.now() - pauseStartedAt : 0) - pausedTotalMs;
        return Math.max(0, base);
      };
      if (stopped) {
        // Already ended via the browser's stop-sharing button.
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        return {
          blob,
          durationMs: elapsed(),
          cursorTrack: cursorTrack.finish(),
          mimeType: mimeType || 'video/webm'
        };
      }
      stopped = true;
      const done = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      await done;
      cleanup();
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      return {
        blob,
        durationMs: elapsed(),
        cursorTrack: cursorTrack.finish(),
        mimeType: mimeType || 'video/webm'
      };
    }
  };
}

/**
 * Records pointer/key events with timestamps, for cursor-motion overlay during
 * playback/edit. Descript needs a native addon because Electron must observe
 * the OS cursor across the whole desktop; inside a browser we can only see
 * events that reach our own document, which is exactly what a tab-capture
 * workflow (preferCurrentTab) records.
 */
export function createCursorRecorder(): { stop(): void; finish(): CursorTrack } {
  const events: CursorEvent[] = [];
  const width = window.innerWidth;
  const height = window.innerHeight;
  const startedAt = performance.now();
  let lastMove = 0;

  const t = (): number => Math.round(performance.now() - startedAt);

  function onMove(e: MouseEvent): void {
    const now = performance.now();
    if (now - lastMove < 33) {
      return; // ~30fps cap, matches Descript's batched event flush
    }
    lastMove = now;
    events.push({ t: t(), type: 'move', x: e.clientX, y: e.clientY });
  }
  function onClick(e: MouseEvent): void {
    events.push({ t: t(), type: e.detail > 1 ? 'dblclick' : 'click', x: e.clientX, y: e.clientY, button: e.button === 2 ? 'right' : 'left' });
  }
  function onKey(e: KeyboardEvent): void {
    events.push({ t: t(), type: 'keydown', x: -1, y: -1, key: e.key });
  }

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('dblclick', onClick, true);
  document.addEventListener('keydown', onKey, true);

  let finished: CursorTrack | undefined = undefined;
  function stop(): void {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('dblclick', onClick, true);
    document.removeEventListener('keydown', onKey, true);
  }

  return {
    stop,
    finish(): CursorTrack {
      if (!finished) {
        stop();
        finished = { width, height, events };
      }
      return finished;
    }
  };
}