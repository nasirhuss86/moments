import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  Play, 
  Pause, 
  RotateCcw, 
  RotateCw, 
  Volume2, 
  Volume1, 
  VolumeX, 
  Repeat, 
  Music,
} from 'lucide-react';
import { cn } from '../../utils/format';

export interface CustomAudioPlayerProps {
  src: string;
  name?: string;
  artist?: string;
  coverUrl?: string;
  autoPlay?: boolean;
  className?: string;
  onError?: () => void;
}

function formatAudioTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const CustomAudioPlayer: React.FC<CustomAudioPlayerProps> = ({
  src,
  name = 'Audio Recording',
  artist = 'Moments Library',
  coverUrl,
  autoPlay = true,
  className = '',
  onError,
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const progressTrackRef = useRef<HTMLDivElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPosition, setHoverPosition] = useState(0);

  const togglePlay = useCallback(() => {
    if (!audioRef.current) return;
    if (audioRef.current.paused || audioRef.current.ended) {
      audioRef.current.play().catch(() => {});
    } else {
      audioRef.current.pause();
    }
  }, []);

  const skip = (seconds: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(duration, audioRef.current.currentTime + seconds));
  };

  const handleVolumeChange = (v: number) => {
    if (!audioRef.current) return;
    const clamped = Math.max(0, Math.min(1, v));
    audioRef.current.volume = clamped;
    setVolume(clamped);
    if (clamped === 0) {
      audioRef.current.muted = true;
      setIsMuted(true);
    } else if (isMuted) {
      audioRef.current.muted = false;
      setIsMuted(false);
    }
  };

  const toggleMute = () => {
    if (!audioRef.current) return;
    if (isMuted) {
      audioRef.current.muted = false;
      setIsMuted(false);
      audioRef.current.volume = volume || 0.7;
    } else {
      audioRef.current.muted = true;
      setIsMuted(true);
    }
  };

  const toggleLoop = () => {
    if (!audioRef.current) return;
    audioRef.current.loop = !isLooping;
    setIsLooping(!isLooping);
  };

  const cycleSpeed = () => {
    if (!audioRef.current) return;
    const speeds = [1, 1.25, 1.5, 2, 0.75];
    const nextIdx = (speeds.indexOf(playbackRate) + 1) % speeds.length;
    const nextRate = speeds[nextIdx];
    audioRef.current.playbackRate = nextRate;
    setPlaybackRate(nextRate);
  };

  // Progress Seek calculation
  const seekTo = (clientX: number) => {
    if (!progressTrackRef.current || !audioRef.current || !duration) return;
    const rect = progressTrackRef.current.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    audioRef.current.currentTime = pos * duration;
    setCurrentTime(pos * duration);
  };

  const handleTrackMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsScrubbing(true);
    seekTo(e.clientX);

    const onMouseMove = (ev: MouseEvent) => {
      seekTo(ev.clientX);
    };

    const onMouseUp = () => {
      setIsScrubbing(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleTrackMouseMove = (e: React.MouseEvent) => {
    if (!progressTrackRef.current || !duration) return;
    const rect = progressTrackRef.current.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverPosition(pos);
    setHoverTime(pos * duration);
  };

  const handleTrackMouseLeave = () => {
    setHoverTime(null);
  };

  // Keyboard controls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) return;

      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        skip(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skip(5);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, isMuted, volume]);

  const progressPercent = duration ? (currentTime / duration) * 100 : 0;
  const remainingTime = Math.max(0, duration - currentTime);

  return (
    <div
      className={cn(
        'relative flex w-full max-w-[420px] mx-auto flex-col gap-6 rounded-[28px] bg-surface/95 dark:bg-[#161622]/95 p-6 sm:p-7 backdrop-blur-2xl border border-[var(--border)] shadow-[0_20px_50px_-15px_rgba(0,0,0,0.18)] dark:shadow-[0_24px_60px_-15px_rgba(0,0,0,0.6)] select-none text-fg transition-all',
        className
      )}
    >
      <audio
        ref={audioRef}
        src={src}
        autoPlay={autoPlay}
        preload="metadata"
        onError={onError}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={() => {
          if (!audioRef.current) return;
          setCurrentTime(audioRef.current.currentTime);
        }}
        onLoadedMetadata={() => {
          if (!audioRef.current) return;
          setDuration(audioRef.current.duration);
        }}
        onEnded={() => {
          if (!isLooping) setIsPlaying(false);
        }}
      />

      {/* Ambient background glow */}
      <div className="absolute -top-12 -left-12 size-44 rounded-full bg-gradient-to-tr from-primary/20 via-violet-500/10 to-transparent blur-3xl pointer-events-none" />

      {/* Header: Cover Art & Track Metadata */}
      <div className="flex items-center gap-4 relative z-10">
        <div className="relative shrink-0">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              className="size-20 sm:size-22 rounded-2xl object-cover shadow-md border border-black/5 dark:border-white/10"
            />
          ) : (
            <div className="flex size-20 sm:size-22 items-center justify-center rounded-2xl bg-gradient-to-tr from-indigo-500/20 via-primary/20 to-purple-500/20 text-primary shadow-sm border border-primary/20">
              <Music size={32} className={cn('transition-transform duration-500', isPlaying && 'scale-110')} />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base sm:text-lg font-bold tracking-tight text-fg" title={name}>
            {name}
          </h3>
          <p className="truncate text-xs sm:text-sm font-medium text-muted mt-0.5">
            {artist}
          </p>
          <div className="flex items-center gap-2 mt-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10.5px] font-mono font-medium">
              <span className={cn('size-1.5 rounded-full bg-primary', isPlaying && 'animate-pulse')} />
              Audio
            </span>
            <span className="text-[11.5px] font-mono text-muted tabular-nums">
              {formatAudioTime(duration)}
            </span>
          </div>
        </div>
      </div>

      {/* Apple Music Scrubber Bar & Timers */}
      <div className="flex flex-col gap-1.5 relative z-10">
        <div
          ref={progressTrackRef}
          onMouseDown={handleTrackMouseDown}
          onMouseMove={handleTrackMouseMove}
          onMouseLeave={handleTrackMouseLeave}
          className="group/track relative h-5 flex items-center cursor-pointer select-none"
        >
          {/* Background Track */}
          <div className="relative w-full h-[4px] group-hover/track:h-[6px] bg-black/10 dark:bg-white/15 rounded-full overflow-hidden transition-all duration-150">
            <div
              className="absolute inset-y-0 left-0 bg-primary rounded-full transition-all"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Scrub Thumb */}
          <div
            className={cn(
              'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3.5 rounded-full bg-primary shadow-[0_1px_5px_rgba(73,56,245,0.5)] transition-transform duration-100 pointer-events-none',
              isScrubbing ? 'scale-125' : 'scale-0 group-hover/track:scale-100'
            )}
            style={{ left: `${progressPercent}%` }}
          />

          {/* Hover Tooltip Timestamp */}
          {hoverTime !== null && (
            <div
              className="absolute bottom-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/85 backdrop-blur-md border border-white/20 text-[10.5px] font-mono text-white shadow-xl pointer-events-none whitespace-nowrap"
              style={{ left: `${hoverPosition * 100}%` }}
            >
              {formatAudioTime(hoverTime)}
            </div>
          )}
        </div>

        {/* Elapsed & Remaining Labels */}
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-muted font-medium select-none px-0.5">
          <span>{formatAudioTime(currentTime)}</span>
          <span>-{formatAudioTime(remainingTime)}</span>
        </div>
      </div>

      {/* Main Playback Controls (Apple Music Layout) */}
      <div className="flex items-center justify-between relative z-10 px-1">
        {/* Playback Speed Pill */}
        <button
          type="button"
          onClick={cycleSpeed}
          className="px-2 h-7 rounded-full text-[11.5px] font-mono font-semibold text-muted hover:text-fg hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition"
          title={`Speed: ${playbackRate}x (click to change)`}
        >
          {playbackRate}×
        </button>

        {/* Rewind 15s */}
        <button
          type="button"
          onClick={() => skip(-15)}
          className="size-10 rounded-full flex items-center justify-center text-muted hover:text-fg hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition"
          title="Rewind 15 seconds"
        >
          <RotateCcw size={18} />
        </button>

        {/* Play / Pause Primary Action */}
        <button
          type="button"
          onClick={togglePlay}
          className="size-14 rounded-full bg-primary hover:bg-primary-hover active:scale-95 text-white shadow-[0_8px_24px_rgba(73,56,245,0.35)] flex items-center justify-center transition-all"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause size={22} className="fill-current" />
          ) : (
            <Play size={22} className="fill-current translate-x-0.5" />
          )}
        </button>

        {/* Forward 15s */}
        <button
          type="button"
          onClick={() => skip(15)}
          className="size-10 rounded-full flex items-center justify-center text-muted hover:text-fg hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition"
          title="Forward 15 seconds"
        >
          <RotateCw size={18} />
        </button>

        {/* Loop Toggle */}
        <button
          type="button"
          onClick={toggleLoop}
          className={cn(
            'size-8 rounded-full flex items-center justify-center transition active:scale-90',
            isLooping
              ? 'text-primary bg-primary/10'
              : 'text-muted hover:text-fg hover:bg-black/5 dark:hover:bg-white/10'
          )}
          title={isLooping ? 'Repeat: On' : 'Repeat: Off'}
        >
          <Repeat size={16} />
        </button>
      </div>

      {/* Volume Row */}
      <div className="flex items-center gap-3 pt-2 border-t border-[var(--border)] relative z-10 px-1">
        <button
          type="button"
          onClick={toggleMute}
          className="size-7 rounded-full flex items-center justify-center text-muted hover:text-fg hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition"
          title={isMuted ? 'Unmute' : 'Mute'}
        >
          {isMuted || volume === 0 ? (
            <VolumeX size={16} />
          ) : volume < 0.5 ? (
            <Volume1 size={16} />
          ) : (
            <Volume2 size={16} />
          )}
        </button>

        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={isMuted ? 0 : volume}
          onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
          className="flex-1 h-1 bg-black/10 dark:bg-white/15 accent-primary rounded-full cursor-pointer"
          aria-label="Volume"
        />
        
        <span className="text-[11px] font-mono text-muted w-7 text-right tabular-nums">
          {isMuted ? '0%' : `${Math.round(volume * 100)}%`}
        </span>
      </div>

    </div>
  );
};
