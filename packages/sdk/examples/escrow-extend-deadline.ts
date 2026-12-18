/**
 * Escrow: extend the deadline with both parties' authorization.
 *
 * `extend_deadline` requires `require_auth()` from **both** the depositor
 * and the beneficiary. A single `signAndSend` only covers the transaction's
 * own source account, so the other party's authorization entry has to be
 * signed separately with `PreparedCall.addAuthorization` *before* the call
 * is sent.
 *
 * ```bash
 * export SOROBAN_SECRET_KEY=S...        # depositor, funded, the tx source
 * export BENEFICIARY_SECRET_KEY=S...    # beneficiary, must also authorize
 * export ESCROW_CONTRACT_ID=C...        # an existing, unexpired escrow
 * pnpm tsx examples/escrow-extend-deadline.ts
 * ```
 */
import { EscrowClient, KeypairSigner } from '../src/index.js';
import { NETWORK, RPC_URL, required } from './_shared.js';

import { checkEqual } from './support.js';

async function main(): Promise<void> {
  const depositor = new KeypairSigner(required('SOROBAN_SECRET_KEY'));
  const beneficiary = new KeypairSigner(required('BENEFICIARY_SECRET_KEY'));

  const escrow = new EscrowClient({
    contractId: required('ESCROW_CONTRACT_ID'),
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK,
    // The depositor is the transaction source; its authorization is covered
    // by the ordinary transaction signature in signAndSend below.
    publicKey: depositor.publicKey,
  });

  const before = await escrow.get();
  const newDeadline = before.deadline + 3600n;

  const call = await escrow.extendDeadline(newDeadline);

  // The beneficiary is NOT the transaction source, so its require_auth()
  // needs a separate, explicitly-signed authorization entry. KeypairSigner
  // implements AuthEntrySigner, so it can sign this directly; a browser
  // wallet would need its own equivalent (e.g. Freighter's signAuthEntry).
  await call.addAuthorization(beneficiary);

  // Only now does the depositor sign and submit the transaction itself.
  const result = await call.signAndSend(depositor);
  console.log('extendDeadline', result.hash);

  const after = await escrow.get();
  checkEqual(after.deadline, newDeadline, 'deadline after extendDeadline');
}

main().catch((cause) => {
  console.error(cause);
  process.exitCode = 1;
});
