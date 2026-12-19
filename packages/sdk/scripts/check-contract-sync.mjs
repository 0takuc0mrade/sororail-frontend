#!/usr/bin/env node
/**
 * Fails when the SDK drifts from the contracts repo (#583).
 *
 * Checks, against `scripts/contract-snapshot.json`:
 *  - the error table in `contracts/common/src/errors.rs` matches the snapshot;
 *  - the public functions of each contract's `src/contract.rs` match the snapshot;
 *  - `ErrorCode` in `src/errors/codes.ts` matches `errors.rs`, and every code has a message;
 *  - every function an SDK client calls exists on its contract.
 *
 * The contracts repo is read from CONTRACTS_DIR, defaulting to `contracts/` at
 * the repo root, where ci.yml checks it out. After a deliberate contract change,
 * run `node packages/sdk/scripts/check-contract-sync.mjs --update` and commit the
 * snapshot.
 *
 * Not checked: argument names. The SDK passes arguments as an object, so they
 * are not parsed here.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sdkRoot = resolve(here, '..');
const contractsDir = resolve(process.env.CONTRACTS_DIR ?? join(sdkRoot, '../../contracts'));
const snapshotPath = join(here, 'contract-snapshot.json');
const update = process.argv.includes('--update');

const CONTRACTS = ['escrow', 'stream', 'vesting', 'recurring', 'batch_payout'];
/** SDK client file to the contract directory it calls. */
const CLIENT_FILES = {
  'escrow.ts': 'escrow',
  'stream.ts': 'stream',
  'vesting.ts': 'vesting',
  'recurring.ts': 'recurring',
  'batchPayout.ts': 'batch_payout',
};

const failures = [];
const fail = (message) => failures.push(message);

function read(path) {
  if (!existsSync(path)) {
    throw new Error(
      `Missing ${path}. Set CONTRACTS_DIR to a checkout of Sororail/sororail-contracts.`
    );
  }
  return readFileSync(path, 'utf8');
}

/** `    Name = 1,` lines in the shared Error enum. */
function parseContractErrors(source) {
  const codes = {};
  for (const match of source.matchAll(/^\s+([A-Z][A-Za-z0-9]*)\s*=\s*(\d+),\s*$/gm)) {
    codes[match[1]] = Number(match[2]);
  }
  return codes;
}

/** `  Name: 1,` entries of the `ErrorCode` object. */
function parseSdkErrorCodes(source) {
  const start = source.indexOf('export const ErrorCode = {');
  const end = source.indexOf('} as const;', start);
  const codes = {};
  for (const match of source.slice(start, end).matchAll(/^\s+([A-Za-z0-9]+):\s*(\d+),/gm)) {
    codes[match[1]] = Number(match[2]);
  }
  return codes;
}

/** Names of the `ErrorCode` keys that have an entry in `errorMessages`. */
function parseSdkMessageKeys(source) {
  const start = source.indexOf('export const errorMessages');
  return [...source.slice(start).matchAll(/^ {2}([A-Za-z0-9]+):/gm)].map((match) => match[1]);
}

/** Public contract functions, as declared in contract.rs. */
function parseContractFunctions(source) {
  return [...new Set([...source.matchAll(/pub fn ([a-z_0-9]+)\s*\(/g)].map((match) => match[1]))];
}

/** Function names an SDK client passes to `prepare` or `read`. */
function parseClientCalls(source) {
  return [
    ...new Set(
      [...source.matchAll(/this\.(?:prepare|read)\(\s*"([a-z_0-9]+)"/g)].map((match) => match[1])
    ),
  ];
}

function compareCodes(label, left, right) {
  for (const name of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (!Object.hasOwn(right, name)) fail(`${label}: ${name} is only on the left`);
    else if (!Object.hasOwn(left, name)) fail(`${label}: ${name} is only on the right`);
    else if (left[name] !== right[name])
      fail(`${label}: ${name} is ${left[name]} on the left, ${right[name]} on the right`);
  }
}

function compareNames(label, left, right) {
  const a = new Set(left);
  const b = new Set(right);
  for (const name of a) if (!b.has(name)) fail(`${label}: ${name} is only on the left`);
  for (const name of b) if (!a.has(name)) fail(`${label}: ${name} is only on the right`);
}

const errorsRs = parseContractErrors(read(join(contractsDir, 'contracts/common/src/errors.rs')));
const liveFunctions = Object.fromEntries(
  CONTRACTS.map((name) => [
    name,
    parseContractFunctions(read(join(contractsDir, `contracts/${name}/src/contract.rs`))),
  ])
);

if (update) {
  const errors = Object.fromEntries(Object.entries(errorsRs).sort(([, a], [, b]) => a - b));
  writeFileSync(snapshotPath, `${JSON.stringify({ errors, functions: liveFunctions }, null, 2)}\n`);
  console.log(`Wrote ${snapshotPath}`);
  process.exit(0);
}

const snapshot = JSON.parse(read(snapshotPath));
compareCodes('errors.rs vs snapshot', errorsRs, snapshot.errors);
for (const name of CONTRACTS) {
  compareNames(
    `${name} functions (contract.rs) vs snapshot`,
    liveFunctions[name],
    snapshot.functions[name] ?? []
  );
}

const sdkCodesSource = read(join(sdkRoot, 'src/errors/codes.ts'));
const sdkCodes = parseSdkErrorCodes(sdkCodesSource);
compareCodes('ErrorCode (codes.ts) vs errors.rs', sdkCodes, errorsRs);
compareNames(
  'errorMessages vs ErrorCode',
  parseSdkMessageKeys(sdkCodesSource),
  Object.keys(sdkCodes)
);

for (const [file, contract] of Object.entries(CLIENT_FILES)) {
  const unknown = parseClientCalls(read(join(sdkRoot, 'src/clients', file))).filter(
    (name) => !liveFunctions[contract].includes(name)
  );
  if (unknown.length > 0) {
    fail(`src/clients/${file} calls ${unknown.join(', ')}, which ${contract} does not export`);
  }
}

if (failures.length > 0) {
  console.error('SDK and contracts are out of sync:');
  for (const message of failures) console.error(`  - ${message}`);
  console.error(
    'If the contracts changed on purpose, update the SDK and run this script with --update.'
  );
  process.exit(1);
}
console.log(
  `SDK matches contracts: ${Object.keys(errorsRs).length} error codes, ${CONTRACTS.length} contracts.`
);
