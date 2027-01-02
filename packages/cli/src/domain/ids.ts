import { randomBytes } from 'node:crypto';

/** Crockford base32, lower case: ids are also file names, and some file systems ignore case. */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const TIME_LENGTH = 10;
const RANDOM_LENGTH = 10;

let lastTime = 0;

/**
 * Create an immutable entity id such as `node_01kdx3f8p2q7w9m4t6zc`.
 *
 * Two branches never hand out the same id, because nothing is read from the
 * project. The leading timestamp keeps ids sorted in creation order, which file
 * listings and therefore layout depend on.
 */
export function createEntityId(prefix: 'node' | 'edge' | 'proposal'): string {
  lastTime = Math.max(Date.now(), lastTime + 1);
  let time = '';
  for (let rest = lastTime, i = 0; i < TIME_LENGTH; i += 1) {
    time = ALPHABET[rest % 32] + time;
    rest = Math.floor(rest / 32);
  }
  return `${prefix}_${time}${encodeIdText(randomBytes(RANDOM_LENGTH))}`;
}

/** One character per byte, using the low five bits. */
export function encodeIdText(bytes: Uint8Array): string {
  return [...bytes].map(byte => ALPHABET[byte % 32]).join('');
}

/** Ids handed out by the old per-project counters, e.g. `node_12`. */
export function isSequentialId(id: string): boolean {
  return /^(node|edge|proposal)_\d{1,9}$/.test(id);
}
