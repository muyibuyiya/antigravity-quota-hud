import { spawn } from 'node:child_process';
import { renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OVERLAY_SCRIPT = join(__dirname, 'overlay-win.ps1');

export function createOverlayManager({ dataDir, onClosed }) {
  const statePath = join(dataDir, 'overlay-state.json');
  let child = null;

  function writeState(payload) {
    try {
      const tmp = `${statePath}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      renameSync(tmp, statePath);
    } catch {
      // Ignore transient lock while PowerShell reads
    }
  }

  function isRunning() {
    return Boolean(child && child.exitCode === null && !child.killed);
  }

  function start() {
    if (process.platform !== 'win32') {
      return { ok: false, error: 'WINDOWS_ONLY', running: false };
    }
    if (isRunning()) {
      return { ok: true, running: true };
    }

    try {
      const proc = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-STA',
          '-WindowStyle',
          'Hidden',
          '-File',
          OVERLAY_SCRIPT,
          '-StateFile',
          statePath,
          '-ParentPid',
          String(process.pid),
        ],
        {
          stdio: 'ignore',
          windowsHide: true,
        }
      );

      child = proc;
      proc.on('exit', () => {
        if (child === proc) {
          child = null;
          if (typeof onClosed === 'function') {
            onClosed();
          }
        }
      });
      proc.on('error', () => {
        if (child === proc) {
          child = null;
        }
      });

      return { ok: true, running: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'SPAWN_FAILED', running: false };
    }
  }

  function stop() {
    if (child && child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // Ignore
      }
    }
    child = null;
    return { ok: true, running: false };
  }

  const cleanup = () => stop();
  process.on('exit', cleanup);
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  return {
    statePath,
    isRunning,
    start,
    stop,
    writeState,
  };
}
