"use client";

import { isValidContractId } from "@sororail/sdk";
import { RPC_URL } from "./network";

/**
 * The registry of contract instances this browser knows about.
 *
 * Each SoroRail contract except `batch_payout` holds **one position per
 * deployed instance** — one escrow, one stream, one grant, one subscription.
 * There is therefore no on-chain index to enumerate: nothing links "my
 * streams" to an account, because each stream is its own contract.
 *
 * So the app keeps a list of addresses the user has told it about. This is
 * exactly the "database is a cache" rule from the spec, in its smallest form:
 * **the addresses are a convenience, and every figure shown for one is read
 * from the chain.** Losing this list loses no money and no state — the
 * contracts are untouched, and re-adding the address restores the view.
 *
 * If the contracts move to an id-keyed design, this file is what disappears.
 */

export type PositionKind = "stream" | "vesting" | "escrow";

export interface Position {
  kind: PositionKind;
  contractId: string;
  /** A name the user gave it. Purely local; never on chain. */
  label: string;
  addedAt: number;
  /** The network/RPC endpoint this position was added against. */
  network: string;
}

/** Longest label kept, in characters (code points). Longer ones are cut (#444). */
export const MAX_LABEL_LENGTH = 80;

/**
 * C0/C1 control characters and the Unicode bidi overrides and isolates. React
 * escapes label text, but labels also reach `title` attributes and file names,
 * where these can hide or reorder what the user sees.
 */
/** Bidi marks, embeddings, overrides and isolates, as code points so the source holds none of them literally. */
const BIDI_CONTROLS = [0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
const UNSAFE_LABEL_CHARS = new RegExp(
  `[\x00-\x1f\x7f-\x9f${BIDI_CONTROLS.map((cp) => String.fromCharCode(cp)).join("")}]`,
  "g",
);

/**
 * Cleans a user-supplied label (#444): strips control and bidi characters,
 * collapses runs of whitespace, trims, and limits it to `MAX_LABEL_LENGTH`
 * characters without splitting a character in two. Returns "" when nothing
 * printable is left, so callers can fall back to the contract ID.
 */
export function sanitizeLabel(raw: string): string {
  const cleaned = raw.replace(UNSAFE_LABEL_CHARS, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  return chars.length > MAX_LABEL_LENGTH ? chars.slice(0, MAX_LABEL_LENGTH).join("").trimEnd() : cleaned;
}

const STORAGE_KEY_PREFIX = "sororail.positions";

/**
 * Schema version of the registry written by this build.
 *
 * The on-disk key carries the version (`sororail.positions.vN`) so a future
 * build can read older keys and upgrade them — see `MIGRATIONS`.
 */
const SCHEMA_VERSION = 2;

const STORAGE_KEY = `${STORAGE_KEY_PREFIX}.v${SCHEMA_VERSION}`;

/**
 * Versioned upgraders applied when reading. The key is the version being
 * upgraded *from*; each step must produce data the next step (or the final
 * validator) accepts, and steps chain until `SCHEMA_VERSION`.
 *
 * When the stored shape changes — say a `network` or `token` field is added —
 * add a step here that fills the new field on every existing entry, then bump
 * `SCHEMA_VERSION` and the key suffix. Without this hook `isPosition` would
 * silently drop every pre-upgrade entry instead of upgrading it.
 */
const MIGRATIONS: Record<number, (data: unknown) => unknown> = {
  1: (data) => {
    if (!Array.isArray(data)) return [];
    return data.map((entry) => {
      if (typeof entry === "object" && entry !== null) {
        return {
          ...entry,
          network: (entry as Record<string, unknown>)["network"] ?? RPC_URL,
        };
      }
      return entry;
    });
  },
};

/** Listeners notified whenever the registry changes (this tab or another). */
const storeListeners = new Set<() => void>();

/**
 * Snapshot caches. `useSyncExternalStore` requires `getSnapshot` to return a
 * stable reference until the store actually changes, so sorted/filtered
 * results are memoised and dropped together on invalidation.
 */
let allSnapshot: Position[] | null = null;
const kindSnapshots = new Map<PositionKind, Position[]>();
let countsSnapshot: Record<PositionKind, number> | null = null;

function invalidateSnapshot(): void {
  allSnapshot = null;
  kindSnapshots.clear();
  countsSnapshot = null;
}

function emit(): void {
  invalidateSnapshot();
  for (const listener of storeListeners) listener();
}

function handleStorageEvent(event: StorageEvent): void {
  // `key === null` means the whole area was cleared.
  if (event.key !== null && !event.key.startsWith(STORAGE_KEY_PREFIX)) return;
  emit();
}

function handlePositionEvent(): void {
  emit();
}

/**
 * Subscribe to registry changes. Compatible with `useSyncExternalStore`:
 * the returned function unsubscribes, and same-tab writes plus other-tab
 * `storage` events both notify.
 */
export function subscribePositions(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const first = storeListeners.size === 0;
  storeListeners.add(listener);
  if (first) {
    window.addEventListener("storage", handleStorageEvent);
    window.addEventListener("sororail:positions", handlePositionEvent);
  }
  return () => {
    storeListeners.delete(listener);
    if (storeListeners.size === 0) {
      window.removeEventListener("storage", handleStorageEvent);
      window.removeEventListener("sororail:positions", handlePositionEvent);
    }
  };
}

/**
 * Memoised registry snapshot for `useSyncExternalStore`.
 *
 * Returns the same array reference until the store changes, which React
 * needs to compare snapshots, and reads localStorage during the first client
 * render — not in an effect — so consumers never paint an empty state first.
 */
export function getPositionsSnapshot(kind?: PositionKind): Position[] {
  if (!kind) {
    if (allSnapshot === null) {
      allSnapshot = read().sort((a, b) => b.addedAt - a.addedAt);
    }
    return allSnapshot;
  }
  let snapshot = kindSnapshots.get(kind);
  if (!snapshot) {
    snapshot = getPositionsSnapshot().filter((position) => position.kind === kind);
    kindSnapshots.set(kind, snapshot);
  }
  return snapshot;
}

export function getPositionCountsSnapshot(): Record<PositionKind, number> {
  if (countsSnapshot === null) {
    const counts: Record<PositionKind, number> = {
      stream: 0,
      vesting: 0,
      escrow: 0,
    };
    for (const position of getPositionsSnapshot()) {
      if (position.kind in counts) {
        counts[position.kind] += 1;
      }
    }
    countsSnapshot = counts;
  }
  return countsSnapshot;
}

export function getPositionCountSnapshot(kind: PositionKind): number {
  return getPositionCountsSnapshot()[kind] ?? 0;
}

/**
 * Run stored JSON through the migration chain so entries written by older
 * builds upgrade to the current schema instead of failing validation.
 *
 * `fromVersion` is the schema of the key the raw JSON came from. Returns
 * `null` when a required step is missing (should not happen while steps are
 * kept chained to `SCHEMA_VERSION`).
 */
function migrate(data: unknown, fromVersion: number): unknown | null {
  let current = data;
  let version = fromVersion;
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) return null;
    current = step(current);
    version += 1;
  }
  return current;
}

function read(): Position[] {
  if (typeof window === "undefined") return [];

  // Prefer the current key, then walk down to older versioned keys so data
  // written before a schema bump is migrated rather than abandoned.
  for (let version = SCHEMA_VERSION; version >= 1; version -= 1) {
    let raw: string | null;
    try {
      raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}.v${version}`);
    } catch {
      return [];
    }
    if (raw === null) continue;

    try {
      const parsed: unknown = JSON.parse(raw);
      const upgraded = migrate(parsed, version);
      if (upgraded === null || !Array.isArray(upgraded)) return [];
      const positions = upgraded.filter(isPosition);
      if (version < SCHEMA_VERSION) {
        // Persist the upgrade under the current key so the next read starts
        // clean. Best effort: a failed write is retried on the next load.
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
        } catch {
          // Quota or private browsing; the in-memory upgrade still applies.
        }
      }
      return positions;
    } catch {
      // A corrupt or unreadable store must not take the app down; the contracts
      // are the source of truth and the user can re-add addresses.
      return [];
    }
  }
  return [];
}

function isPosition(value: unknown): value is Position {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate["contractId"] === "string" &&
    typeof candidate["label"] === "string" &&
    typeof candidate["addedAt"] === "number" &&
    Number.isFinite(candidate["addedAt"]) &&
    typeof candidate["kind"] === "string" &&
    ["stream", "vesting", "escrow"].includes(
      candidate["kind"] as string,
    ) &&
    typeof candidate["network"] === "string"
  );
}

function write(positions: Position[]): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
  } catch {
    // Do not notify subscribers when persistence failed; their next read
    // would return stale data and imply that the update was saved.
    return false;
  }
  window.dispatchEvent(new Event("sororail:positions"));
  return true;
}

export function listPositions(kind?: PositionKind): Position[] {
  return getPositionsSnapshot(kind);
}

export function addPosition(
  kind: PositionKind,
  contractId: string,
  label: string,
  network: string = RPC_URL,
): boolean {
  const normalized = contractId.trim().toUpperCase();
  const existing = read();
  if (
    existing.some(
      (p) => p.contractId.toUpperCase() === normalized && p.network === network,
    )
  ) {
    return false;
  }
  return write([
    ...existing,
    {
      kind,
      contractId: normalized,
      label: sanitizeLabel(label) || normalized,
      addedAt: Date.now(),
      network,
    },
  ]);
}

export function removePosition(contractId: string): void {
  const normalized = contractId.trim().toUpperCase();
  write(read().filter((p) => p.contractId.toUpperCase() !== normalized));
}

/** Reinsert a previously removed position, e.g. from an undo toast. */
export function restorePosition(position: Position): void {
  const normalized = position.contractId.trim().toUpperCase();
  const existing = read();
  if (
    existing.some(
      (p) =>
        p.contractId.toUpperCase() === normalized &&
        p.network === position.network,
    )
  ) {
    return;
  }
  write([...existing, { ...position, contractId: normalized }]);
}

export function renamePosition(contractId: string, label: string): void {
  const trimmed = sanitizeLabel(label);
  if (!trimmed) return;
  const normalized = contractId.trim().toUpperCase();
  write(
    read().map((p) => (p.contractId.toUpperCase() === normalized ? { ...p, label: trimmed } : p)),
  );
}

/**
 * Largest backup `importPositions` will parse: 1 MiB, measured in characters
 * (a lower bound on bytes). A real backup is a few KB; anything this large is
 * the wrong file, and parsing it can freeze the tab (#443).
 */
export const MAX_IMPORT_SIZE = 1024 * 1024;

/**
 * Serialise the registry so it can be backed up or moved to another browser.
 * The `version` field lets a later build refuse or upgrade the file instead of
 * guessing at its shape.
 */
export function exportPositions(): string {
  return JSON.stringify({ version: SCHEMA_VERSION, positions: read() }, null, 2);
}

/**
 * The position array inside a backup: `{version, positions}` (current) or a
 * bare array (backups written before the version field existed, treated as
 * version 1). Throws on an unknown or newer version.
 */
function backupPositions(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Expected a SoroRail positions backup.");
  }
  const { version, positions } = parsed as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new Error("This backup has no valid version number.");
  }
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `This backup is schema version ${version}, but this app reads up to version ${SCHEMA_VERSION}. Update the app and try again.`,
    );
  }
  if (!Array.isArray(positions)) {
    throw new Error("Expected a JSON array of positions.");
  }
  const upgraded = migrate(positions, version);
  if (!Array.isArray(upgraded)) {
    throw new Error(`Backups of schema version ${version} cannot be read by this app.`);
  }
  return upgraded;
}

export interface ImportPositionsResult {
  added: number;
  skipped: number;
}

/**
 * Merge positions from a previously exported JSON string into the
 * registry. Existing contract IDs are left untouched (skipped) rather than
 * overwritten, so importing never silently discards a local rename.
 */
export function importPositions(json: string): ImportPositionsResult {
  if (json.length > MAX_IMPORT_SIZE) {
    throw new Error(
      `That file is too large to be a positions backup (limit ${MAX_IMPORT_SIZE / 1024} KB).`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const upgraded = backupPositions(parsed).map((item) => {
    if (
      typeof item === "object" &&
      item !== null &&
      typeof (item as Record<string, unknown>)["network"] !== "string"
    ) {
      return { ...item, network: RPC_URL };
    }
    return item;
  });
  const incoming = upgraded.filter(isPosition);
  if (incoming.length === 0) {
    throw new Error("No valid positions found in that file.");
  }

  const existing = read();
  const existingKeys = new Set(
    existing.map((p) => `${p.network}::${p.contractId.toUpperCase()}`),
  );
  const toAdd: Position[] = [];
  for (const p of incoming) {
    const normalizedId = p.contractId.trim().toUpperCase();
    const key = `${p.network}::${normalizedId}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      // Imported files are user-supplied JSON: clean the label like any other.
      toAdd.push({ ...p, contractId: normalizedId, label: sanitizeLabel(p.label) || normalizedId });
    }
  }

  write([...existing, ...toAdd]);

  return { added: toAdd.length, skipped: incoming.length - toAdd.length };
}

/** A contract address is a 56-character `C…` strkey. */
export function looksLikeContractId(value: string): boolean {
  return isValidContractId(value);
}
