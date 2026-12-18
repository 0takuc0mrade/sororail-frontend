import { describe, expect, it } from "vitest";
import { StreamClient } from "../src/clients/stream.js";
import { VestingClient } from "../src/clients/vesting.js";
import { KeypairSigner } from "../src/signers/index.js";
import { clientOptions } from "./helpers/rpc.js";

describe("SDK stream and vesting views and transfers", () => {
  const signer = new KeypairSigner.random();
  const token = "CABD7T2MPEKP42GHZG54KJXDDZSD5FL2V7YXSVEXQDV2G5MY6Q7M2ZC2";

  it("StreamClient.previewCreate rejects a non-positive rate", () => {
    const client = new StreamClient({ ...clientOptions, publicKey: signer.publicKey });
    expect(() =>
      client.previewCreate({
        sender: signer.publicKey,
        recipient: signer.publicKey,
        token,
        ratePerSecond: 0n,
        start: 1000n,
        stop: 2000n,
        cancellable: true,
      }),
    ).toThrow();
  });

  it("StreamClient.transferRecipient rejects a no-op when the current recipient is known", () => {
    const client = new StreamClient({ ...clientOptions, publicKey: signer.publicKey });
    expect(() => client.transferRecipient(signer.publicKey, signer.publicKey)).toThrow();
  });

  it("VestingClient.claimAmount rejects a non-positive amount", () => {
    const client = new VestingClient({ ...clientOptions, publicKey: signer.publicKey });
    expect(() => client.claimAmount(0n)).toThrow();
  });

  it("VestingClient.transferBeneficiary rejects the grantor as the new beneficiary", () => {
    const client = new VestingClient({ ...clientOptions, publicKey: signer.publicKey });
    expect(() =>
      client.transferBeneficiary(signer.publicKey, { grantor: signer.publicKey }),
    ).toThrow();
  });
});
