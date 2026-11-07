import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  Play, 
  Pause, 
  Volume2, 
  Volume1, 
  VolumeX, 
  Maximize, 
  Minimize, 
  PictureInPicture, 
} from 'lucide-react';
import { cn } from '../../utils/format';

export interface CustomVideoPlayerProps {
  src: string;
  poster?: string;
  autoPlay?: boolean;
  className?: string;
  title?: string;
  onError?: () => void;
  onLoadedData?: () => void;
  onEnded?: () => void;
}

function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const CustomVideoPlayer: React.FC<CustomVideoPlayerProps> = ({
  src,
  poster,
  autoPlay = true,
  className = '',
  title: _title,
  onError,
  onLoadedData,
  onEnded,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const progressTrackRef = useRef<HTMLDivElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  // Browsers allow delayed autoplay reliably when playback starts muted.
  const [isMuted, setIsMuted] = useState(autoPlay);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showControls, setShowControls] = useState(true);
  const [showRemaining, setShowRemaining] = useState(true);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPosition, setHoverPosition] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  
  // Quick micro-pulse animation indicator when user clicks video
  const [flashAction, setFlashAction] = useState<'play' | 'pause' | null>(null);
  const flashTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hideTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const triggerFlash = (action: 'play' | 'pause') => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlashAction(action);
    flashTimerRef.current = setTimeout(() => {
      setFlashAction(null);
    }, 450);
  };

  // Play / Pause toggle
  const togglePlay = useCallback(() => {
    if (!videoRef.current) return;
    if (videoRef.current.paused || videoRef.current.ended) {
      videoRef.current.play().then(() => {
        triggerFlash('play');
      }).catch(() => {});
    } else {
      videoRef.current.pause();
      triggerFlash('pause');
    }
  }, []);

  // Skip seconds
  const skip = useCallback((seconds: number) => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = Math.max(0, Math.min(duration, videoRef.current.currentTime + seconds));
  }, [duration]);

  // Volume change
  const handleVolumeChange = (newVolume: number) => {
    if (!videoRef.current) return;
    const clamped = Math.max(0, Math.min(1, newVolume));
    videoRef.current.volume = clamped;
    setVolume(clamped);
    if (clamped === 0) {
      videoRef.current.muted = true;
      setIsMuted(true);
    } else if (isMuted) {
      videoRef.current.muted = false;
      setIsMuted(false);
    }
  };

  const toggleMute = () => {
    if (!videoRef.current) return;
    if (isMuted) {
      videoRef.current.muted = false;
      setIsMuted(false);
      videoRef.current.volume = volume || 0.7;
    } else {
      videoRef.current.muted = true;
      setIsMuted(true);
    }
  };

  // Fullscreen toggle
  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // Picture in picture
  const togglePiP = async () => {
    if (!videoRef.current) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  };

  // Speed selection
  const cycleSpeed = () => {
    if (!videoRef.current) return;
    const speeds = [1, 1.25, 1.5, 2, 0.5];
    const nextIdx = (speeds.indexOf(playbackRate) + 1) % speeds.length;
    const nextRate = speeds[nextIdx];
    videoRef.current.playbackRate = nextRate;
    setPlaybackRate(nextRate);
  };

  // Progress Seek calculation
  const seekTo = (clientX: number) => {
    if (!progressTrackRef.current || !videoRef.current || !duration) return;
    const rect = progressTrackRef.current.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    videoRef.current.currentTime = pos * duration;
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

  // Auto-hide controls
  const handleUserActivity = () => {
    setShowControls(true);
    if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
    if (isPlaying && !isScrubbing) {
      hideTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, 2400);
    }
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Keyboard navigation inside video
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) return;
      if (!containerRef.current?.contains(activeEl) && !isFullscreen) return;

      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'j') {
        e.preventDefault();
        skip(-5);
      } else if (e.key === 'ArrowRight' || e.key === 'l') {
        e.preventDefault();
        skip(5);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.1);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, skip, volume, isFullscreen, toggleMute]);

  const progressPercent = duration ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration ? (bufferedEnd / duration) * 100 : 0;
  const remainingTime = Math.max(0, duration - currentTime);

  return (
    <div
      ref={containerRef}
      onMouseMove={handleUserActivity}
      onMouseEnter={handleUserActivity}
      className={cn(
        'group relative flex size-full items-center justify-center overflow-hidden bg-black select-none',
        !showControls && isPlaying ? 'cursor-none' : 'cursor-default',
        className
      )}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        autoPlay={autoPlay}
        muted={isMuted}
        playsInline
        preload="metadata"
        onLoadedData={onLoadedData}
        onPlay={() => {
          setIsPlaying(true);
          handleUserActivity();
        }}
        onPause={() => {
          setIsPlaying(false);
          setShowControls(true);
        }}
        onTimeUpdate={() => {
          if (!videoRef.current) return;
          setCurrentTime(videoRef.current.currentTime);
          if (videoRef.current.buffered.length > 0) {
            setBufferedEnd(videoRef.current.buffered.end(videoRef.current.buffered.length - 1));
          }
        }}
        onLoadedMetadata={() => {
          if (!videoRef.current) return;
          setDuration(videoRef.current.duration);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setShowControls(true);
          onEnded?.();
        }}
        onError={onError}
        onClick={togglePlay}
        className="size-full object-contain cursor-pointer"
      />

      {/* Subtle Micro-pulse feedback on Click (Apple style - only animates briefly then disappears) */}
      {flashAction && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="flex size-14 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md shadow-2xl animate-out fade-out zoom-out-95 duration-300">
            {flashAction === 'play' ? (
              <Play size={26} className="fill-current translate-x-0.5 text-white" />
            ) : (
              <Pause size={26} className="fill-current text-white" />
            )}
          </div>
        </div>
      )}

      {/* Apple-Style Minimal Floating Glass Scrubber Capsule */}
      <div
        className={cn(
          'absolute bottom-5 z-30 transition-all duration-300 ease-out sm:bottom-6',
          isFullscreen ? 'left-1/2 w-[92vw] -translate-x-1/2' : 'inset-x-3',
          showControls || isScrubbing || !isPlaying
            ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto'
            : 'opacity-0 translate-y-3 scale-[0.98] pointer-events-none'
        )}
      >
        <div
          className={cn(
            'mx-auto flex items-center h-11 rounded-full bg-black/65 backdrop-blur-2xl border border-white/[0.16] shadow-[0_16px_40px_rgba(0,0,0,0.65)] text-white select-none',
            isFullscreen
              ? 'w-[92vw] max-w-[500px] gap-2 px-3 sm:w-[460px] sm:px-3.5'
              : 'w-full max-w-[500px] gap-1.5 px-2 sm:gap-2 sm:px-3.5',
          )}
        >
          
          {/* Play / Pause Toggle Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="size-8 rounded-full flex items-center justify-center hover:bg-white/15 active:scale-90 transition-all text-white shrink-0"
          >
            {isPlaying ? (
              <Pause size={15} className="fill-current" />
            ) : (
              <Play size={15} className="fill-current translate-x-0.5" />
            )}
          </button>

          {/* Current Time */}
          <span className="text-[11.5px] font-mono tabular-nums text-white/90 font-medium select-none shrink-0 px-0.5">
            {formatTime(currentTime)}
          </span>

          {/* Apple Scrub Bar */}
          <div
            ref={progressTrackRef}
            onMouseDown={handleTrackMouseDown}
            onMouseMove={handleTrackMouseMove}
            onMouseLeave={handleTrackMouseLeave}
            className="group/track relative flex-1 min-w-0 h-6 flex items-center cursor-pointer select-none mx-1"
          >
            {/* Background Track */}
            <div className="relative w-full h-[3.5px] group-hover/track:h-[5px] bg-white/20 rounded-full overflow-hidden transition-all duration-150">
              {/* Buffered Progress */}
              <div
                className="absolute inset-y-0 left-0 bg-white/30 rounded-full transition-all"
                style={{ width: `${bufferedPercent}%` }}
              />
              {/* Played Progress (Clean Apple White) */}
              <div
                className="absolute inset-y-0 left-0 bg-white rounded-full shadow-[0_0_6px_rgba(255,255,255,0.7)]"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            {/* Apple Scrubber Thumb Handle */}
            <div
              className={cn(
                'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3 rounded-full bg-white shadow-[0_1px_5px_rgba(0,0,0,0.6)] transition-transform duration-100 pointer-events-none',
                isScrubbing ? 'scale-125 ring-2 ring-white/50' : 'scale-0 group-hover/track:scale-100'
              )}
              style={{ left: `${progressPercent}%` }}
            />

            {/* Hover Tooltip Timestamp */}
            {hoverTime !== null && (
              <div
                className="absolute bottom-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/85 backdrop-blur-md border border-white/20 text-[10.5px] font-mono text-white shadow-xl pointer-events-none whitespace-nowrap"
                style={{ left: `${hoverPosition * 100}%` }}
              >
                {formatTime(hoverTime)}
              </div>
            )}
          </div>

          {/* Remaining Time (or Total Duration) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowRemaining((r) => !r);
            }}
            className={cn("text-[11.5px] font-mono tabular-nums text-white/60 hover:text-white/90 select-none shrink-0 px-0.5 transition-colors", isFullscreen ? "" : "hidden lg:block")}
            title="Click to toggle remaining / total time"
          >
            {showRemaining ? `-${formatTime(remainingTime)}` : formatTime(duration)}
          </button>

          {/* Divider */}
          <div className="w-[1px] h-3.5 bg-white/15 shrink-0 mx-0.5" />

          {/* Volume Control with hover-reveal slider */}
          <div className="group/vol relative flex items-center shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleMute();
              }}
              className="size-7 rounded-full flex items-center justify-center hover:bg-white/15 active:scale-90 transition-all text-white/80 hover:text-white shrink-0"
              title={isMuted ? 'Unmute (m)' : 'Mute (m)'}
            >
              {isMuted || volume === 0 ? (
                <VolumeX size={15} />
              ) : volume < 0.5 ? (
                <Volume1 size={15} />
              ) : (
                <Volume2 size={15} />
              )}
            </button>
            <div
              className={cn(
                isFullscreen
                  ? 'flex w-0 items-center overflow-hidden transition-all duration-200 group-hover/vol:w-16'
                  : 'pointer-events-none absolute bottom-full left-1/2 z-50 -translate-x-1/2 rounded-full bg-black/85 p-2 opacity-0 shadow-lg backdrop-blur-md transition-opacity',
                !isFullscreen && (showControls || isScrubbing || !isPlaying) && 'group-hover/vol:pointer-events-auto group-hover/vol:opacity-100 group-focus-within/vol:pointer-events-auto group-focus-within/vol:opacity-100',
              )}
            >
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  e.stopPropagation();
                  handleVolumeChange(parseFloat(e.target.value));
                }}
                className={cn("h-1 cursor-pointer rounded-full bg-white/20 accent-white", isFullscreen ? "ml-1 w-14" : "block w-16")}
                aria-label="Volume"
              />
            </div>
          </div>

          {/* Playback Speed Pill */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              cycleSpeed();
            }}
            className="px-1.5 h-6 rounded-full hover:bg-white/15 active:scale-95 transition-all text-[11px] font-semibold text-white/80 hover:text-white shrink-0"
            title={`Speed: ${playbackRate}x (click to change)`}
          >
            {playbackRate}×
          </button>

          {/* Picture in Picture */}
          {'pictureInPictureEnabled' in document && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePiP();
              }}
              className={cn("size-7 rounded-full flex items-center justify-center hover:bg-white/15 active:scale-90 transition-all text-white/80 hover:text-white shrink-0 hidden", isFullscreen ? "sm:flex" : "lg:flex")}
              title="Picture in Picture"
            >
              <PictureInPicture size={14} />
            </button>
          )}

          {/* Fullscreen */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFullscreen();
            }}
            className="size-7 rounded-full flex items-center justify-center hover:bg-white/15 active:scale-90 transition-all text-white/80 hover:text-white shrink-0"
            title={isFullscreen ? 'Exit Fullscreen (f)' : 'Fullscreen (f)'}
          >
            {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
          </button>

        </div>
      </div>
    </div>
  );
};
