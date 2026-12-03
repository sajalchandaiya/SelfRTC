import type { ErrorCode } from '@selfrtc/protocol';

export class SelfRTCError extends Error {
  constructor(
    readonly code: ErrorCode | 'timeout' | 'connection_closed' | 'connection_failed',
    message: string,
  ) {
    super(message);
    this.name = 'SelfRTCError';
  }
}
