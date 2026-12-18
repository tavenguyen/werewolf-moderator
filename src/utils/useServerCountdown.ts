import { useEffect, useState } from 'react';

export interface ServerCountdownOptions {
  deadlineAt: number | null | undefined;
  serverClockOffsetMs?: number;
  isPaused?: boolean;
  pausedRemainingSeconds?: number | null;
  fallbackSeconds?: number;
  tickMs?: number;
}

/**
 * Tính số giây còn lại từ deadlineAt (theo đồng hồ server) và độ lệch đồng hồ serverClockOffsetMs.
 */
export function computeServerCountdownSeconds(
  options: Omit<ServerCountdownOptions, 'tickMs'> & { nowMs?: number }
): number {
  const {
    deadlineAt,
    serverClockOffsetMs = 0,
    isPaused = false,
    pausedRemainingSeconds,
    fallbackSeconds = 0,
    nowMs = Date.now(),
  } = options;

  if (isPaused && pausedRemainingSeconds != null) {
    return Math.max(0, Math.ceil(pausedRemainingSeconds));
  }

  if (deadlineAt == null || !Number.isFinite(deadlineAt)) {
    return Math.max(0, Math.ceil(fallbackSeconds));
  }

  const effectiveNow = nowMs + serverClockOffsetMs;
  return Math.max(0, Math.ceil((deadlineAt - effectiveNow) / 1000));
}

/**
 * Hook đếm ngược đồng bộ theo đồng hồ server, khởi tạo tức thì (không chớp 0s/180s)
 * và tự động đóng băng khi ván đấu đang tạm dừng.
 */
export function useServerCountdown(options: ServerCountdownOptions): number {
  const {
    deadlineAt,
    serverClockOffsetMs = 0,
    isPaused = false,
    pausedRemainingSeconds,
    fallbackSeconds = 0,
    tickMs = 250,
  } = options;

  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    computeServerCountdownSeconds({
      deadlineAt,
      serverClockOffsetMs,
      isPaused,
      pausedRemainingSeconds,
      fallbackSeconds,
    })
  );

  const [prevDeps, setPrevDeps] = useState({
    deadlineAt,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds,
    fallbackSeconds,
  });

  if (
    prevDeps.deadlineAt !== deadlineAt ||
    prevDeps.serverClockOffsetMs !== serverClockOffsetMs ||
    prevDeps.isPaused !== isPaused ||
    prevDeps.pausedRemainingSeconds !== pausedRemainingSeconds ||
    prevDeps.fallbackSeconds !== fallbackSeconds
  ) {
    setPrevDeps({
      deadlineAt,
      serverClockOffsetMs,
      isPaused,
      pausedRemainingSeconds,
      fallbackSeconds,
    });
    setSecondsLeft(
      computeServerCountdownSeconds({
        deadlineAt,
        serverClockOffsetMs,
        isPaused,
        pausedRemainingSeconds,
        fallbackSeconds,
      })
    );
  }

  useEffect(() => {
    const update = () => {
      const next = computeServerCountdownSeconds({
        deadlineAt,
        serverClockOffsetMs,
        isPaused,
        pausedRemainingSeconds,
        fallbackSeconds,
      });
      setSecondsLeft(next);
      return next;
    };

    const initial = update();
    if (isPaused || deadlineAt == null || initial <= 0) {
      return;
    }

    const interval = window.setInterval(() => {
      const next = update();
      if (next <= 0) {
        window.clearInterval(interval);
      }
    }, tickMs);

    return () => window.clearInterval(interval);
  }, [deadlineAt, serverClockOffsetMs, isPaused, pausedRemainingSeconds, fallbackSeconds, tickMs]);

  return secondsLeft;
}
