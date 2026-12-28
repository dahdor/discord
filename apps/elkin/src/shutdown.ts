export interface ShutdownController {
  isShuttingDown: () => boolean;
  trigger: (reason: string, exitCode: number) => void;
}

export interface ShutdownOptions {
  destroy: () => Promise<void>;
  exit: (code: number) => void;
  timeoutMs?: number;
  log?: (message: string) => void;
  logError?: (message: string) => void;
}

const DEFAULT_TIMEOUT_MS = 5_000;

export function createShutdownController(
  options: ShutdownOptions,
): ShutdownController {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const log = options.log ?? console.log;
  const logError = options.logError ?? console.error;

  let shuttingDown = false;
  let exited = false;

  const finish = (code: number): void => {
    if (exited) return;
    exited = true;
    options.exit(code);
  };

  return {
    isShuttingDown: () => shuttingDown,
    trigger: (reason: string, exitCode: number): void => {
      if (shuttingDown) return;
      shuttingDown = true;
      log(`shutting down elkin (${reason})...`);

      const timer = setTimeout(() => {
        logError(
          `shutdown timed out after ${timeoutMs}ms (${reason}); forcing exit`,
        );
        finish(exitCode);
      }, timeoutMs);

      options
        .destroy()
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          logError(`client destroy error: ${message}`);
        })
        .finally(() => {
          clearTimeout(timer);
          finish(exitCode);
        });
    },
  };
}
