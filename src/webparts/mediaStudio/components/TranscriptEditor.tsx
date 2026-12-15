/**
 * Transcript editor — Descript's text-based editing surface.
 * Words are clickable chips; click to toggle removed. Removed words are
 * struck through and excluded from playback/export.
 */
import * as React from 'react';
import type { TranscriptWord } from '../studio/types';
import { formatTimecode, groupIntoSentences } from '../studio/editing';
import styles from './TranscriptEditor.module.scss';

export interface ITranscriptEditorProps {
  transcript: TranscriptWord[];
  onToggleWord: (index: number) => void;
  /** Highlight the word active at the current playback position. */
  activeIndex?: number;
  /** Click a word to seek playback to its start. */
  onSeekWord?: (index: number) => void;
}

export default class TranscriptEditor extends React.Component<ITranscriptEditorProps> {
  public render(): React.ReactElement {
    const { transcript, onToggleWord, activeIndex, onSeekWord } = this.props;

    if (transcript.length === 0) {
      return (
        <div className={styles.empty}>
          <p>No transcript yet.</p>
          <p className={styles.emptyHint}>
            Transcription runs server-side (Azure AI Speech with word timestamps).
            The transcript JSON is stored alongside the recording; edit it here to cut video.
          </p>
        </div>
      );
    }

    const sentences: TranscriptWord[][] = groupIntoSentences(transcript);
    // Map sentence words back to global indices for removal handlers.
    let offset = 0;
    const sentenceNodes = sentences.map((sentence: TranscriptWord[]) => {
      const startIndex = offset;
      offset += sentence.length;
      return (
        <p key={startIndex} className={styles.sentence}>
          {sentence.map((word: TranscriptWord, i: number) => {
            const globalIndex = startIndex + i;
            const isActive = globalIndex === activeIndex;
            const cls = [
              styles.word,
              word.removed ? styles.removed : '',
              isActive ? styles.active : ''
            ].join(' ');
            return (
              <span
                key={globalIndex}
                className={cls}
                title={`${formatTimecode(word.start)} – ${formatTimecode(word.end)}${word.removed ? ' (removed)' : ''}`}
                onClick={() => {
                  if (onSeekWord) {
                    onSeekWord(globalIndex);
                  }
                  onToggleWord(globalIndex);
                }}
              >
                {word.text}{' '}
              </span>
            );
          })}
        </p>
      );
    });

    const removedCount = transcript.filter((w) => w.removed).length;

    return (
      <div className={styles.transcriptEditor}>
        <div className={styles.toolbar}>
          <span className={styles.count}>{transcript.length} words</span>
          {removedCount > 0 && (
            <span className={styles.removedCount}>{removedCount} removed (will be cut)</span>
          )}
        </div>
        <div className={styles.body}>{sentenceNodes}</div>
      </div>
    );
  }
}