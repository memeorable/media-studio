/**
 * Cursor overlay renderer — draws recorded mouse motion/clicks over playback,
 * the browser analog of Descript's cursor-motion feature (their Rust rdev
 * addon exists only because Electron must observe the OS cursor; inside a
 * browser we render the DOM events we captured during recording).
 */
import type { CursorTrack } from './types';

const CLICK_DURATION_MS = 350;
const MOVE_SAMPLE_MS = 50;

/** Precompute a sampled path of cursor positions for fast lookup at time t. */
export function buildCursorFrames(track: CursorTrack): CursorFrame[] {
  const frames: CursorFrame[] = [];
  let lastT = -MOVE_SAMPLE_MS;
  for (let i = 0; i < track.events.length; i++) {
    const e = track.events[i];
    if (e.type === 'move' && e.t - lastT >= MOVE_SAMPLE_MS) {
      frames.push({ t: e.t, kind: 'move', x: e.x, y: e.y });
      lastT = e.t;
    } else if (e.type === 'click' || e.type === 'dblclick') {
      frames.push({ t: e.t, kind: 'click', x: e.x, y: e.y, button: e.button });
    }
  }
  return frames;
}

export interface CursorFrame {
  t: number;
  kind: 'move' | 'click';
  x: number;
  y: number;
  button?: string;
}

/**
 * Renders the cursor at `timeMs` onto a canvas sized to the recording.
 * Returns the position for the caller to also use for hit-testing.
 */
export function renderCursorOverlay(
  ctx: CanvasRenderingContext2D,
  frames: CursorFrame[],
  trackWidth: number,
  trackHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  timeMs: number
): { x: number; y: number } | undefined {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);

  // Scale recorded coordinates (viewport space) into canvas space.
  const sx = canvasWidth / Math.max(1, trackWidth);
  const sy = canvasHeight / Math.max(1, trackHeight);

  // Find the latest move frame at or before timeMs.
  let pos: { x: number; y: number } | undefined = undefined;
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    if (f.t <= timeMs) {
      pos = { x: f.x, y: f.y };
      break;
    }
  }
  if (!pos) {
    return undefined;
  }

  const cx = pos.x * sx;
  const cy = pos.y * sy;

  // Click ripple if a click happened within the last CLICK_DURATION_MS.
  for (const f of frames) {
    if ((f.kind === 'click') && timeMs >= f.t && timeMs - f.t < CLICK_DURATION_MS) {
      const progress = (timeMs - f.t) / CLICK_DURATION_MS;
      const radius = 6 + progress * 22;
      ctx.beginPath();
      ctx.arc(f.x * sx, f.y * sy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = f.button === 'right' ? 'rgba(255,120,120,0.9)' : 'rgba(120,180,255,0.9)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  // Cursor glyph (arrow).
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 17);
  ctx.lineTo(4.5, 13);
  ctx.lineTo(7.5, 19);
  ctx.lineTo(10, 18);
  ctx.lineTo(7, 12);
  ctx.lineTo(12, 12);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.strokeStyle = 'rgba(0,0,0,0.8)';
  ctx.lineWidth = 1.2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  return pos;
}