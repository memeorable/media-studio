/**
 * Main studio component — capture controls + playback + transcript editor.
 * Mirrors Descript's layout: capture on top, timeline/transcript below.
 */
import * as React from 'react';
import { useRecording } from '../studio/useRecording';
import PlaybackSurface from './PlaybackSurface';
import TranscriptEditor from './TranscriptEditor';
import type { TranscriptWord } from '../studio/types';
import { formatTimecode } from '../studio/editing';
import styles from './StudioShell.module.scss';

export default function StudioShell(): React.ReactElement {
  const rec = useRecording();
  const [withMic, setWithMic] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState<number | undefined>(undefined);
  const [transcript, setTranscript] = React.useState<TranscriptWord[]>([]);

  const selectedSegment = rec.segments.length > 0 ? rec.segments[rec.segments.length - 1] : undefined;

  const handleStart = async (): Promise<void> => {
    setActiveIndex(undefined);
    setTranscript([]);
    await rec.start({ withMicrophone: withMic });
  };

  const handleStop = async (): Promise<void> => {
    await rec.stop();
  };

  const toggleWord = (index: number): void => {
    setTranscript((prev) => {
      const next = [...prev];
      if (next[index]) {
        next[index] = { ...next[index], removed: !next[index].removed };
      }
      return next;
    });
  };

  const seekToWord = (index: number): void => {
    const w = transcript[index];
    if (w) {
      setActiveIndex(index);
      // PlaybackSurface seeks internally; here we just update active word.
    }
  };

  const isRecording = rec.state === 'recording' || rec.state === 'paused';
  const canCapture = rec.supportInfo.supported && !isRecording;

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <h2 className={styles.title}>Media Studio</h2>
        <span className={styles.subtitle}>Screen recording + text-based editing</span>
      </header>

      {!rec.supportInfo.supported && (
        <div className={styles.errorBanner}>
          <strong>Capture unavailable:</strong> {rec.supportInfo.reason}
        </div>
      )}
      {rec.error && <div className={styles.errorBanner}>{rec.error}</div>}

      <section className={styles.captureBar}>
        <button
          type="button"
          className={`${styles.recordButton} ${isRecording ? styles.recording : ''}`}
          disabled={!canCapture}
          onClick={isRecording ? handleStop : handleStart}
        >
          {isRecording ? '■ Stop' : '● Record'}
        </button>

        {isRecording && (
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={rec.isPaused ? rec.resume : rec.pause}
          >
            {rec.isPaused ? '▶ Resume' : '❚❚ Pause'}
          </button>
        )}

        <label className={styles.micToggle}>
          <input
            type="checkbox"
            checked={withMic}
            disabled={isRecording}
            onChange={(e) => setWithMic(e.target.checked)}
          />
          Microphone
        </label>

        {isRecording && (
          <span className={styles.timer}>
            {formatTimecode(rec.elapsedMs)} {rec.isPaused ? '(paused)' : ''}
          </span>
        )}
      </section>

      {selectedSegment && (
        <section className={styles.segmentList}>
          <h3>Sessions ({rec.segments.length})</h3>
          <ul>
            {rec.segments.map((seg, i) => (
              <li key={seg.createdAt} className={i === rec.segments.length - 1 ? styles.activeSegment : ''}>
                <span>
                  {formatTimecode(seg.durationMs)} · {(seg.sizeBytes / 1024 / 1024).toFixed(1)} MB
                  {seg.cursorTrack && seg.cursorTrack.events.length > 0 && ' · cursor track ✓'}
                </span>
                <button type="button" className={styles.removeButton} onClick={() => rec.removeSegment(i)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {selectedSegment && (
        <section className={styles.playbackSection}>
          <PlaybackSurface segment={selectedSegment} transcript={transcript.length > 0 ? transcript : undefined} />
        </section>
      )}

      {selectedSegment && (
        <section className={styles.transcriptSection}>
          <h3>Transcript (text-based editing)</h3>
          <TranscriptEditor
            transcript={transcript}
            onToggleWord={toggleWord}
            activeIndex={activeIndex}
            onSeekWord={seekToWord}
          />
        </section>
      )}

      {rec.segments.length > 0 && (
        <section className={styles.exportSection}>
          <h3>Export</h3>
          <p className={styles.exportHint}>
            Export spec is generated client-side; the actual transcode runs server-side
            (Azure Media Services / ffmpeg). See DESCRIPT-ANALYSIS.md §5.3.
          </p>
          <button
            type="button"
            className={styles.exportButton}
            onClick={() => {
              const spec = rec.exportProject();
              if (spec) {
                // In production: POST to an Azure Function that enqueues the job.
                // eslint-disable-next-line @rushstack/no-new-null -- JSON.stringify pretty-print arg (2-space indent)
                console.log('Export spec:', JSON.stringify(spec, null, 2));
                alert('Export spec logged to console. Wire to your export endpoint here.');
              }
            }}
          >
            Generate export spec
          </button>
        </section>
      )}
    </div>
  );
}