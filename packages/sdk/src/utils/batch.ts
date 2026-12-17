/**
 * #77 — Batch/multi-get helper for reading several positions in fewer round
 * trips. Each read is an independent Soroban simulation, so they run
 * concurrently rather than one after another.
 *
 * Pass one thunk per read. Each thunk is a call to a typed client method, so
 * the compiler checks its name and arguments (#591).
 *
 * @example
 * ```ts
 * const values = await batchRead([
 *   () => streamClient.get_balance(streamId),
 *   () => vestingClient.get_vested(vestingId),
 *   () => escrowClient.get_balance(escrowId),
 * ]);
 * // values[0] → the first successful result, in input order
 * // if any read rejects, the whole batch rejects
 * ```
 */
export async function batchRead<T>(calls: Array<() => Promise<T>>): Promise<T[]> {
  return Promise.all(calls.map(async (call) => call()));
}

/**
 * Returns one settled result per call in input order. Successful reads keep
 * their values, while failed reads retain their rejection reasons so callers
 * can render partial success without losing track of which call failed.
 */
export async function batchReadSafe<T>(
  calls: Array<() => Promise<T>>,
): Promise<PromiseSettledResult<T>[]> {
  return Promise.allSettled(calls.map(async (call) => call()));
}
