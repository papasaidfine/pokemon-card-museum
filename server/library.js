// Library jobs for the admin page: sync the card list, survey what is on disk, estimate,
// download, verify, re-index. One job runs at a time, in a child process (library-worker.js),
// and keeps running when the browser that started it goes away.

import { fork } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { UserError } from './errors.js';

const WORKER = fileURLToPath(new URL('./library-worker.js', import.meta.url));
// What each kind of job is told to work on: nothing, or a choice of sets.
const KINDS = { sync: false, survey: false, index: false, plan: true, fetch: true, verify: true };
const LOG_LINES = 200;
const STOP_GRACE_MS = 30_000;

const now = () => new Date().toISOString();

function cleanSets(sets) {
  if (sets === 'all') return 'all';
  if (!Array.isArray(sets) || !sets.length || sets.some((id) => typeof id !== 'string' || !/^[\w.-]{1,40}$/.test(id))) {
    throw new UserError('Choose the sets to work on.');
  }
  return [...new Set(sets)];
}

export class Library {
  #assetsDir;
  #child = null;
  #job = null;
  #killTimer = null;
  /** The outcome of the last job of each kind, plus `survey`: the set list with what is on disk. */
  #results = {};

  constructor(assetsDir) {
    this.#assetsDir = assetsDir;
  }

  async status() {
    const disk = await statfs(this.#assetsDir).catch(() => null);
    return {
      job: this.#job && { ...this.#job, log: this.#job.log.slice(-12) },
      results: this.#results,
      freeBytes: disk ? disk.bavail * disk.bsize : null,
    };
  }

  /** @param {{sets?: string[] | 'all', deep?: boolean}} [options] */
  start(kind, { sets, deep } = {}) {
    if (!(kind in KINDS)) throw new UserError('Unknown job.');
    if (this.#job) throw new UserError('Another library job is still running.', 409);
    const selection = KINDS[kind] ? cleanSets(sets) : undefined;

    const job = { kind, sets: selection, startedAt: now(), progress: null, log: [], stopping: false };
    const child = fork(WORKER, [], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    let outcome = null;

    child.on('message', (message) => {
      if (message.type === 'log') {
        job.log.push(message.line);
        if (job.log.length > LOG_LINES) job.log.shift();
      } else if (message.type === 'progress') {
        job.progress = message.progress;
      } else {
        outcome = message;
      }
    });
    child.on('exit', () => {
      clearTimeout(this.#killTimer);
      // `selection`: the sets the job was asked to work on (a result may carry its own `sets` count).
      const base = { at: now(), startedAt: job.startedAt, selection };
      if (outcome?.type === 'done') {
        this.#results[kind] = { ...base, ...outcome.result };
        if ('survey' in outcome) this.#results.survey = { at: base.at, sets: outcome.survey };
      } else if (job.stopping) {
        this.#results[kind] = { ...base, stopped: true, ...job.progress };
      } else {
        this.#results[kind] = { ...base, error: outcome?.error ?? 'The job ended unexpectedly.', log: job.log.slice(-5) };
      }
      this.#child = null;
      this.#job = null;
    });

    child.send({ kind, assetsDir: this.#assetsDir, sets: selection, deep });
    this.#child = child;
    this.#job = job;
  }

  /**
   * A download is asked to finish the cards in flight, so its bookkeeping is written;
   * every other job, and a download that does not wind down in time, is simply ended.
   */
  stop() {
    if (!this.#job || this.#job.stopping) return;
    this.#job.stopping = true;
    const child = this.#child;
    if (this.#job.kind === 'fetch') {
      child.send({ type: 'stop' });
      this.#killTimer = setTimeout(() => child.kill(), STOP_GRACE_MS);
    } else {
      child.kill();
    }
  }

  close() {
    clearTimeout(this.#killTimer);
    this.#child?.kill();
  }
}
