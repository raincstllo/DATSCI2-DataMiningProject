// Launches the Python pipeline as a child process and tracks its progress in memory.
// the analysis runs on its own: shortly after records change, and once when the server starts.
// one run does both analyses (retention and revenue) so the data is only cleaned once
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const readline = require('readline');
const config = require('../config');

// The saved result types. Must match ANALYSES in analysis/run.py.
const ANALYSES = {
  retention: 'Patient retention segments (K-Means)',
  revenue: 'Revenue forecast (Random Forest) and service combinations (Apriori)',
};

// wait this long after the last change before running, so several quick edits
// (e.g. adding a patient and then their visit) start one run instead of many
const DEBOUNCE_MS = 5000;
// the python script doesn't need the login secrets, so we remove them before starting it
const SECRET_ENV = ['JWT_SECRET', 'OWNER_PASSWORD_HASH', 'OWNER_USERNAME'];
// only the latest run is kept, in memory, since the page only shows the latest one.
// only one run can go at a time, since spark uses a lot of memory
let lastJob = null;
// a run is waiting for the debounce timer
let timer = null;
// records changed while a run was going, so run again once it finishes
let rerunAfter = false;

function publicJob(job) {
  const { child, timer, ...rest } = job;
  return rest;
}

function childEnv() {
  const env = { ...process.env };
  for (const key of SECRET_ENV) delete env[key];
  return env;
}

function killTree(child) {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
}

function isRunning() {
  return lastJob?.status === 'running';
}

function finish(job, status, error) {
  if (job.status !== 'running') return;
  clearTimeout(job.timer);
  job.status = status;
  job.finishedAt = new Date().toISOString();
  if (error) job.error = error;
  if (rerunAfter) {
    rerunAfter = false;
    requestRun('records changed');
  }
}

/** Ask for a run. Waits DEBOUNCE_MS, or until the current run ends, so changes are batched. */
function requestRun(reason) {
  if (isRunning()) {
    rerunAfter = true;
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    start(reason);
  }, DEBOUNCE_MS);
}

function start(reason) {
  const job = {
    id: randomUUID(),
    reason,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    steps: [],
    error: null,
  };

  // Argument array with a fixed argument, no shell.
  // this is safer than building a command string like "python run.py " + type, because
  // someone could sneak extra commands into that string (command injection)
  const child = spawn(config.analysisPython, [config.analysisScript, 'all'], {
    cwd: config.root,
    env: childEnv(),
    shell: false,
    windowsHide: true,
  });
  job.child = child;
  // stop the analysis if it takes too long so it can't get stuck forever
  job.timer = setTimeout(() => {
    killTree(child);
    finish(job, 'failed', 'Analysis timed out');
  }, config.analysisTimeoutMs);

  // python prints one JSON line per step (see log_step in common.py). we read them as they
  // come in and save them on the job, and the frontend asks for the status every second to show progress
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return; // ignore non-JSON output such as Spark shutdown messages
    }
    if (!event || typeof event.step !== 'string') return;
    job.steps.push({ ...event, at: new Date().toISOString() });
    if (event.step === 'error') job.error = String(event.message || 'Analysis failed');
  });
  child.stderr.resume(); // drain Spark/JVM logs without storing them

  child.on('error', () => finish(job, 'failed', 'Could not start the analysis process'));
  child.on('close', (code) => {
    if (code === 0 && !job.error) finish(job, 'succeeded');
    else finish(job, 'failed', job.error || `Analysis exited with code ${code}`);
  });

  lastJob = job;
}

/**
 * Also run once a day (just after midnight, computer time), so patients who become due for
 * a follow-up are listed even on days when no records change.
 */
function scheduleDaily() {
  const next = new Date();
  next.setHours(24, 5, 0, 0); // 12:05 AM tomorrow
  setTimeout(() => {
    requestRun('daily update');
    scheduleDaily();
  }, next.getTime() - Date.now());
}

/** What the dashboards show: the latest run and whether another one is waiting. */
function status() {
  return {
    job: lastJob ? publicJob(lastJob) : null,
    queued: timer !== null || rerunAfter,
  };
}

module.exports = { ANALYSES, requestRun, scheduleDaily, status };
