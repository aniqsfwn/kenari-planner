import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { resolve } from 'node:path'

// Starts a private copy of the simulator for tests and evaluation runs, on a free port, with practice controls on.

export interface RunningSimulator { url: string, stop: () => void, process: ChildProcess }

export function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port
      srv.close(() => res(port))
    })
    srv.on('error', rej)
  })
}

export async function startSimulator(simDir: string, scenario: string, env: Record<string, string> = {}): Promise<RunningSimulator> {
  const port = await freePort()
  const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
  const child = spawn(python, [resolve(simDir, 'app', 'server.py')], {
    env: { ...process.env, SCENARIO: resolve(scenario), PORT: String(port), ALLOW_RESET: '1', MODE: 'manual', ...env },
    stdio: 'ignore',
  })
  const url = `http://127.0.0.1:${port}`
  const stop = () => {
    if (!child.killed) child.kill()
  }
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${url}/master`, { signal: AbortSignal.timeout(1000) })
      if (res.ok) return { url, stop, process: child }
    }
    catch {
      // not listening yet
    }
    if (child.exitCode !== null) break
    await new Promise(r => setTimeout(r, 150))
  }
  stop()
  throw new Error(`the simulator did not start (${python} ${simDir})`)
}
