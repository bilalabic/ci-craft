// Licensed under the Apache License, Version 2.0 (see root LICENSE).
export function computeTotalCents(subtotalCents, discountPct) {
  return Math.round(subtotalCents * (1 - discountPct / 100));
}
