// `npm run dev` (design §3.5, requirement 24.1): starts the API and the SPA side by side, forwards
// their output, and stops both when either exits or on Ctrl+C. Plain Node, no package.
import { spawn } from 'node:child_process';

const commands = ['npm run dev -w server', 'npm run dev -w client'];

const children = commands.map((command) => {
  const child = spawn(command, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  return child;
});

let stopping = false;

// With shell: true the child is the shell, so on Windows taskkill /T ends the whole tree under it.
function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on(
      'error',
      () => {},
    );
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already exited.
    }
  }
}

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) stop(child);
}

for (const child of children) {
  child.on('exit', (code) => stopAll(code ?? 1));
  child.on('error', (error) => {
    console.error(error.message);
    stopAll(1);
  });
}

process.on('SIGINT', () => stopAll(130));
process.on('SIGTERM', () => stopAll(143));
