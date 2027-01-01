// Sobe a API (com --watch) e o Vite juntos.
import { spawn } from 'node:child_process'
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit' })
const procs = [run(['--env-file-if-exists=.env', '--watch', 'server/index.ts']), run(['node_modules/vite/bin/vite.js'])]
const stop = () => { procs.forEach((p) => p.kill()); process.exit() }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
