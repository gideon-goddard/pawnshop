// Minimal dotenv loader (no external dependency).
// Reads .env in the project root and sets process.env for any variable not
// already defined in the environment. Safe to call multiple times.
// Intended for local development — production should inject env vars directly.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENV_PATH = fileURLToPath(new URL('../.env', import.meta.url));

let loaded = false;

export function loadEnv() {
  if (loaded) return;
  loaded = true;
  let text;
  try {
    text = readFileSync(ENV_PATH, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return; // no .env — rely on process.env
    throw err;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    // Strip surrounding quotes.
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}
