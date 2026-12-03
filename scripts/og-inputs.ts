/// <reference types="bun" />
/**
 * What the link-preview card is drawn from: the photo, the name, the roles
 * (site.title) and the domain. `bun run og` stores this hash next to the card,
 * and check:dist fails when it no longer matches, so a changed name, title or
 * photo can't ship with a stale card.
 */

import { readFileSync } from 'node:fs';
import { site } from '../src/data/site';

export const ogCard = 'src/assets/austin-falk-og.png';
export const ogStamp = 'src/assets/austin-falk-og.sha256';

export function ogInputsHash() {
  const hash = new Bun.CryptoHasher('sha256');
  hash.update(readFileSync('src/assets/austin-falk.jpeg'));
  hash.update(JSON.stringify([site.name, site.title, new URL(site.url).host]));
  return hash.digest('hex');
}
