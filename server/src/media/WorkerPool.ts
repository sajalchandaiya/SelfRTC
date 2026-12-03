import * as mediasoup from 'mediasoup';
import type { types } from 'mediasoup';
import { createLogger } from '../logger.js';

const log = createLogger('workers');

/** One mediasoup Worker (a C++ subprocess) per CPU core; rooms are spread round-robin. */
export class WorkerPool {
  private workers: types.Worker[] = [];
  private next = 0;

  private constructor(private readonly onWorkerDied: (err: Error) => void) {}

  static async create(count: number, onWorkerDied: (err: Error) => void): Promise<WorkerPool> {
    const pool = new WorkerPool(onWorkerDied);
    for (let i = 0; i < count; i++) {
      const worker = await mediasoup.createWorker({ logLevel: 'warn' });
      worker.on('died', (err) => {
        log.error('mediasoup worker died', { pid: worker.pid, error: String(err) });
        pool.onWorkerDied(err);
      });
      pool.workers.push(worker);
    }
    log.info('workers started', { count, mediasoupVersion: mediasoup.version });
    return pool;
  }

  get size(): number {
    return this.workers.length;
  }

  nextWorker(): types.Worker {
    const worker = this.workers[this.next % this.workers.length];
    if (!worker) throw new Error('no mediasoup workers available');
    this.next++;
    return worker;
  }

  close(): void {
    for (const w of this.workers) w.close();
    this.workers = [];
  }
}
