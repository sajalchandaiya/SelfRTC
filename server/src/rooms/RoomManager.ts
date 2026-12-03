import type { WorkerPool } from '../media/WorkerPool.js';
import { Room } from './Room.js';

/** Creates rooms lazily on first use and forgets them when they close. */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly pending = new Map<string, Promise<Room>>();

  constructor(
    private readonly workers: WorkerPool,
    private readonly onRoomClosed?: (name: string) => void,
  ) {}

  /** Returns an open room and attaches one connection to it (caller must detach later). */
  async acquire(name: string): Promise<Room> {
    const existing = this.rooms.get(name);
    if (existing && !existing.closed) {
      existing.attachConnection();
      return existing;
    }
    let creating = this.pending.get(name);
    if (!creating) {
      creating = Room.create(name, this.workers.nextWorker()).then((room) => {
        this.rooms.set(name, room);
        room.setOnClose(() => {
          if (this.rooms.get(name) === room) this.rooms.delete(name);
          this.onRoomClosed?.(name);
        });
        return room;
      });
      this.pending.set(name, creating);
      creating.finally(() => this.pending.delete(name)).catch(() => {});
    }
    const room = await creating;
    if (room.closed) return this.acquire(name);
    room.attachConnection();
    return room;
  }

  get(name: string): Room | undefined {
    return this.rooms.get(name);
  }

  stats(): { rooms: number; peers: number } {
    let peers = 0;
    for (const r of this.rooms.values()) peers += r.joinedPeers().length;
    return { rooms: this.rooms.size, peers };
  }

  closeAll(): void {
    for (const room of [...this.rooms.values()]) room.close();
  }
}
