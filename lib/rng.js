// 32-bit xorshift PRNG. Fully deterministic and serializable so a saved
// game restores the exact same random sequence.

// Degenerate state: xorshift with state 0 always produces 0.
const FALLBACK_SEED = 0x9e3779b9;

export function createRNG(seed) {
  let state = (seed >>> 0) || FALLBACK_SEED;
  return {
    next() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state >>> 0;
    },
    nextFloat() {
      return (this.next() >>> 0) / 0xffffffff;
    },
    nextInt(max) {
      if (max <= 0) return 0;
      return Math.floor(this.nextFloat() * max);
    },
    getState() {
      return state;
    },
    setState(s) {
      state = (s >>> 0) || FALLBACK_SEED;
    },
  };
}

// Non-cryptographic random seed for new games. Saved with the game so the
// economy can be regenerated exactly on load.
export function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0] >>> 0;
}
