/**
 * Playback surface — video element + cursor overlay canvas + transport controls.
 * Applies text-based edits by seeking over removed ranges during playback.
 */
import * as React from 'react';
import type { RecordingSegment, TranscriptWord } from '../studio/types';
import { buildCursorFrames, renderCursorOverlay, type CursorFrame } from '../studio/cursorOverlay';
import { formatTimecode, keptRanges, mapPlaybackTime, wordAt } from '../studio/editing';
import styles from './PlaybackSurface.module.scss';

export interface IPlaybackSurfaceProps {
  segment: RecordingSegment;
  /** Optional edited transcript; when present, playback skips removed words. */
  transcript?: TranscriptWord[];
}

interface IPlaybackSurfaceState {
  playing: boolean;
  currentTimeMs: number;
  cursorFrames: CursorFrame[] | undefined;
}

export default class PlaybackSurface extends React.Component<IPlaybackSurfaceProps, IPlaybackSurfaceState> {
  private videoRef = React.createRef<HTMLVideoElement>();
  private canvasRef = React.createRef<HTMLCanvasElement>();
  private rafRef: number | undefined = undefined;

  constructor(props: IPlaybackSurfaceProps) {
    super(props);
    this.state = {
      playing: false,
      currentTimeMs: 0,
      cursorFrames: props.segment.cursorTrack ? buildCursorFrames(props.segment.cursorTrack) : undefined
    };
  }

  public componentDidMount(): void {
    this.startLoop();
  }

  public componentWillUnmount(): void {
    this.stopLoop();
  }

  private startLoop(): void {
    const tick = (): void => {
      const video = this.videoRef.current;
      if (video) {
        this.setState({ currentTimeMs: video.currentTime * 1000 });
        this.drawOverlay();
      }
      this.rafRef = requestAnimationFrame(tick);
    };
    this.rafRef = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafRef !== undefined) {
      cancelAnimationFrame(this.rafRef);
      this.rafRef = undefined;
    }
  }

  private drawOverlay(): void {
    const canvas = this.canvasRef.current;
    const video = this.videoRef.current;
    const { cursorFrames } = this.state;
    const { segment } = this.props;
    if (!canvas || !video || !cursorFrames || !segment.cursorTrack) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    // Size canvas to the video's display size.
    const rect = video.getBoundingClientRect();
    if (canvas.width !== rect.width || canvas.height !== rect.height) {
      canvas.width = rect.width;
      canvas.height = rect.height;
    }
    renderCursorOverlay(
      ctx,
      cursorFrames,
      segment.cursorTrack.width,
      segment.cursorTrack.height,
      canvas.width,
      canvas.height,
      video.currentTime * 1000
    );
  }

  private togglePlay = (): void => {
    const video = this.videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused) {
      // play() may reject (e.g. autoplay policy); swallow — pause state syncs via events.
      video.play().catch(() => undefined);
      this.setState({ playing: true });
    } else {
      video.pause();
      this.setState({ playing: false });
    }
  };

  private onTimeUpdate = (): void => {
    const video = this.videoRef.current;
    const { transcript } = this.props;
    if (!video || !transcript || transcript.length === 0) {
      return;
    }
    // Text-based editing: if we're inside a removed range, skip forward to the
    // next kept word. (Preview-level edit; final cut is server-side.)
    const wall = video.currentTime * 1000;
    const mapped = mapPlaybackTime(transcript, wall, 'forward');
    if (mapped === undefined) {
      // Inside a removed range — find the next kept word and seek there.
      let next: TranscriptWord | undefined = undefined;
      for (let i = 0; i < transcript.length; i++) {
        const w = transcript[i];
        if (!w.removed && w.start > wall) {
          next = w;
          break;
        }
      }
      if (next) {
        video.currentTime = next.start / 1000;
      }
    }
  };

  private seekTo = (ms: number): void => {
    const video = this.videoRef.current;
    if (video) {
      video.currentTime = ms / 1000;
      this.setState({ currentTimeMs: ms });
    }
  };

  public render(): React.ReactElement {
    const { segment, transcript } = this.props;
    const { playing, currentTimeMs } = this.state;
    const ranges = transcript && transcript.length > 0 ? keptRanges(transcript) : undefined;
    const totalMs = ranges
      ? ranges.reduce((sum, r) => sum + (r.end - r.start), 0)
      : segment.durationMs;
    const activeWord = transcript && transcript.length > 0 ? wordAt(transcript, currentTimeMs) : undefined;

    return (
      <div className={styles.playbackSurface}>
        <div className={styles.videoWrap}>
          <video
            ref={this.videoRef}
            src={segment.url}
            onTimeUpdate={this.onTimeUpdate}
            onPlay={() => this.setState({ playing: true })}
            onPause={() => this.setState({ playing: false })}
            className={styles.video}
          />
          {segment.cursorTrack && <canvas ref={this.canvasRef} className={styles.cursorCanvas} />}
        </div>
        <div className={styles.controls}>
          <button type="button" className={styles.playButton} onClick={this.togglePlay}>
            {playing ? '❚❚ Pause' : '▶ Play'}
          </button>
          <span className={styles.timecode}>
            {formatTimecode(currentTimeMs)} / {formatTimecode(totalMs)}
          </span>
          {activeWord && <span className={styles.activeWord}>“{activeWord.text}”</span>}
          <input
            type="range"
            className={styles.scrubber}
            min={0}
            max={Math.max(1, Math.round(totalMs))}
            value={Math.round(currentTimeMs)}
            onChange={(e) => this.seekTo(Number(e.target.value))}
          />
        </div>
      </div>
    );
  }
}