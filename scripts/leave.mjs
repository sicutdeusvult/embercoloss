// How a command-line script that has talked to the network leaves.
//
// process.exit() ends the process at once, without waiting for the runtime's own background work. On Windows with Node 23 and later that
// is a known crash (nodejs/node#56645): a fetch followed closely by process.exit() aborts inside libuv with
//   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c
// and exit code 3221226505, AFTER everything the script had to say was printed. The report is right and the exit code is not: a caller
// that reads the code (a test, a deploy script, `&&` in a shell) sees a crash where the script said 0 or 1. Node 22 does not do this.
//
// So: say the exit code and let the event loop run dry, which is how a process ends in good order. The script is done when it calls this,
// so whatever it still holds open (the keep-alive socket of an RPC client, say) is told not to keep the process waiting. Only if something
// still holds the loop open after `graceMs` (a timer some module left running) is the process ended by hand, and by then the requests are
// long over. The timer itself never keeps the process alive.
export function leave(code = 0, graceMs = 8000) {
  process.exitCode = code;
  try { for (const h of process._getActiveHandles?.() || []) if (h !== process.stdout && h !== process.stderr && typeof h.unref === 'function') h.unref(); } catch {}
  const timer = setTimeout(() => process.exit(code), graceMs); timer.unref?.(); return code;
}
