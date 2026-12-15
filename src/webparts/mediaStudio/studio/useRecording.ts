/**
 * Recording session state — orchestrates capture -> segment -> project.
 * Uses React hooks so the web part can drive the UI.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { startCapture, queryCaptureSupport, type CaptureHandle } from './capture';
import type { CaptureState, RecordingSegment } from './types';

export interface UseRecordingResult {
  state: CaptureState;
  error: string | undefined;
  segments: RecordingSegment[];
  projectName: string;
  setProjectName: (name: string) => void;
  supportInfo: { supported: boolean; reason?: string };
  start: (options?: { withMicrophone?: boolean }) => Promise<void>;
  stop: () => Promise<RecordingSegment | undefined>;
  pause: () => void;
  resume: () => void;
  isPaused: boolean;
  elapsedMs: number;
  removeSegment: (index: number) => void;
  exportProject: () => { keepRanges: Array<{ start: number; end: number }> } | undefined;
}

export function useRecording(): UseRecordingResult {
  const [state, setState] = useState<CaptureState>('idle');
  const [error, setError] = useState<string | undefined>(undefined);
  const [segments, setSegments] = useState<RecordingSegment[]>([]);
  const [projectName, setProjectName] = useState<string>('Untitled project');
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const handleRef = useRef<CaptureHandle | undefined>(undefined);
  const timerRef = useRef<number | undefined>(undefined);
  const supportInfo = useRef(queryCaptureSupport());

  const stopTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearInterval(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    timerRef.current = window.setInterval(() => {
      if (handleRef.current) {
        setElapsedMs(handleRef.current.elapsedMs());
      }
    }, 250);
  }, [stopTimer]);

  useEffect(() => () => {
    stopTimer();
    if (handleRef.current) {
      handleRef.current.stop().catch(() => undefined);
    }
  }, [stopTimer]);

  const start = useCallback(async (options?: { withMicrophone?: boolean }) => {
    setError(undefined);
    if (!supportInfo.current.supported) {
      setError(supportInfo.current.reason || 'Capture is not supported.');
      return;
    }
    setState('requesting');
    try {
      const handle = await startCapture({
        withMicrophone: options?.withMicrophone ?? false,
        preferCurrentTab: true
      });
      handleRef.current = handle;
      setState('recording');
      setElapsedMs(0);
      startTimer();
    } catch (e: unknown) {
      const err = e as { name?: string; message?: string };
      setState('idle');
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
        setError('Capture cancelled or permission denied.');
      } else {
        setError(err?.message || 'Capture failed to start.');
      }
    }
  }, [startTimer]);

  const stop = useCallback(async (): Promise<RecordingSegment | undefined> => {
    stopTimer();
    const handle = handleRef.current;
    handleRef.current = undefined;
    if (!handle) {
      setState('idle');
      return undefined;
    }
    setState('stopped');
    try {
      const result = await handle.stop();
      const segment: RecordingSegment = {
        url: URL.createObjectURL(result.blob),
        durationMs: result.durationMs,
        sizeBytes: result.blob.size,
        createdAt: Date.now(),
        cursorTrack: result.cursorTrack,
        transcript: []
      };
      setSegments((prev) => [...prev, segment]);
      setState('idle');
      setIsPaused(false);
      return segment;
    } catch (e: unknown) {
      const err = e as { message?: string };
      setError(err?.message || 'Failed to finalize recording.');
      setState('idle');
      return undefined;
    }
  }, [stopTimer]);

  const pause = useCallback(() => {
    if (handleRef.current && !handleRef.current.isPaused()) {
      handleRef.current.pause();
      setIsPaused(true);
      setState('paused');
    }
  }, []);

  const resume = useCallback(() => {
    if (handleRef.current && handleRef.current.isPaused()) {
      handleRef.current.resume();
      setIsPaused(false);
      setState('recording');
    }
  }, []);

  const removeSegment = useCallback((index: number) => {
    setSegments((prev) => {
      const target = prev[index];
      if (target) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((_, i) => i !== index);
    });
  }, []);

  const exportProject = useCallback(() => {
    // Single-segment projects export directly; multi-segment concatenation is
    // a server-side concern (see DESCRIPT-ANALYSIS.md §5.3).
    if (segments.length === 0) {
      return undefined;
    }
    const first = segments[0];
    if (!first.transcript || first.transcript.length === 0) {
      return { keepRanges: [{ start: 0, end: first.durationMs }] };
    }
    const kept = first.transcript.filter((w) => !w.removed);
    if (kept.length === 0) {
      return { keepRanges: [] };
    }
    return { keepRanges: [{ start: kept[0].start, end: kept[kept.length - 1].end }] };
  }, [segments]);

  return {
    state,
    error,
    segments,
    projectName,
    setProjectName,
    supportInfo: supportInfo.current,
    start,
    stop,
    pause,
    resume,
    isPaused,
    elapsedMs,
    removeSegment,
    exportProject
  };
}