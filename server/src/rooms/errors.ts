import type { ErrorCode } from '@openrtc/protocol';

/** Error returned to the client as `{ ok: false, error: { code, message } }`. */
export class RpcError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
