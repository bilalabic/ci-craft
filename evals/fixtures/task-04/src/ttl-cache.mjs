// Synthetic eval fixture (task-04: flaky-triage-no-sleep).
export class TtlCache {
  #store = new Map();

  set(key, value, ttlMs) {
    const existing = this.#store.get(key);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      this.#store.delete(key);
    }, ttlMs);
    this.#store.set(key, { value, timer });
  }

  get(key) {
    return this.#store.get(key)?.value;
  }

  clear() {
    for (const entry of this.#store.values()) clearTimeout(entry.timer);
    this.#store.clear();
  }
}
