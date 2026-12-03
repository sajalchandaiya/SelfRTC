import type { ErrorCode } from '@openrtc/protocol';

export class OpenRTCError extends Error {
  constructor(
    readonly code: ErrorCode | 'timeout' | 'connection_closed' | 'connection_failed',
    message: string,
  ) {
    super(message);
    this.name = 'OpenRTCError';
  }
}
