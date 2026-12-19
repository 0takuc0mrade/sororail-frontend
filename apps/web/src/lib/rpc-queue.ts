/**
 * Concurrency-limited RPC call queue with exponential backoff on HTTP 429
 * rate-limit responses (#635).
 *
 * When many position cards mount at once each would fire an RPC call
 * immediately, risking a burst of 429s that leaves every card in an error
 * state. This module serialises those calls through a fixed-width window and
 * retries 429s with jittered exponential backoff so the page recovers silently.
 */

/** Maximum number of RPC calls in flight at the same time. */
export const RPC_CONCURRENCY = 4;

/** Starting backoff before the first retry after a 429, in ms. */
export const RPC_BACKOFF_BASE_MS = 500;

/** Maximum backoff cap, in ms. */
export const RPC_BACKOFF_MAX_MS = 30_000;

/** Maximum number of retries before the error is re-thrown. */
export const RPC_MAX_RETRIES = 5;

type Task<T> = () => Promise<T>;

interface QueueEntry {
  run: () => Promise<void>;
}

function isRateLimitError(error: unknown): boolean {
  if (error instanceof Error) {
    // Stellar SDK wraps HTTP errors; look for a 429 status in the message or a
    // dedicated property that some SDK versions expose.
    const msg = error.message.toLowerCase();
    if (msg.includes('429') || msg.includes('too many requests') || msg.includes('rate limit')) {
      return true;
    }
  }
  // Some SDK versions attach a numeric `status` or `code` field.
  if (typeof error === 'object' && error !== null) {
    const status =
      (error as Record<string, unknown>).status ?? (error as Record<string, unknown>).code;
    if (status === 429 || status === '429') return true;
  }
  return false;
}

function backoffMs(attempt: number): number {
  const base = RPC_BACKOFF_BASE_MS * 2 ** attempt;
  // ±25% jitter to avoid thundering-herd when many cards retry together.
  const jitter = base * 0.25 * (Math.random() * 2 - 1);
  return Math.min(base + jitter, RPC_BACKOFF_MAX_MS);
}

class RpcQueue {
  private running = 0;
  private readonly queue: QueueEntry[] = [];

  private drain(): void {
    while (this.running < RPC_CONCURRENCY && this.queue.length > 0) {
      const entry = this.queue.shift()!;
      this.running++;
      entry.run().finally(() => {
        this.running--;
        this.drain();
      });
    }
  }

  enqueue<T>(task: Task<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = async (): Promise<void> => {
        let attempt = 0;
        while (true) {
          try {
            resolve(await task());
            return;
          } catch (error) {
            if (isRateLimitError(error) && attempt < RPC_MAX_RETRIES) {
              const delay = backoffMs(attempt);
              attempt++;
              await new Promise<void>((r) => setTimeout(r, delay));
              // continue loop — retry
            } else {
              reject(error);
              return;
            }
          }
        }
      };
      this.queue.push({ run });
      this.drain();
    });
  }
}

/** Singleton queue shared by all position cards in the app. */
const defaultQueue = new RpcQueue();

/**
 * Enqueues an RPC call through the shared concurrency-limited queue.
 * 429 responses are retried with exponential backoff; other errors propagate
 * immediately.
 */
export function enqueueRpcCall<T>(task: Task<T>): Promise<T> {
  return defaultQueue.enqueue(task);
}
