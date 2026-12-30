function distribute(total, count) {
  const shares = Array(count).fill(0);
  if (count <= 0 || total <= 0) return shares;
  const each = Math.floor(total / count);
  let leftover = total - each * count;
  for (let index = 0; index < count; index += 1) {
    shares[index] = each + (leftover > 0 ? 1 : 0);
    if (leftover > 0) leftover -= 1;
  }
  return shares;
}

function portions(raw, total) {
  const floored = raw.map(value => Math.floor(value));
  let leftover = total - floored.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (const item of order) {
    if (leftover <= 0) break;
    floored[item.index] += 1;
    leftover -= 1;
  }
  return floored;
}

/** Integer shares that add up to 100 and stay proportional to the weights. */
export function scoreShares(weights) {
  const values = (weights || []).map(weight => Math.max(0, Number(weight) || 0));
  if (!values.length) return [];
  const total = values.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) return distribute(100, values.length);
  return portions(values.map(weight => (100 * weight) / total), 100);
}

/**
 * Set one share directly. The other shares keep their proportions and fill
 * whatever is left, so the slider position is the percentage of the score.
 */
export function applyScoreShare(weights, index, nextShare) {
  const current = scoreShares(weights);
  if (!current.length || index < 0 || index >= current.length) return current;
  if (current.length === 1) return [100];
  const share = Math.max(0, Math.min(100, Math.round(Number(nextShare) || 0)));
  const remaining = 100 - share;
  const others = current.map((value, item) => (item === index ? 0 : value));
  const otherTotal = others.reduce((sum, value) => sum + value, 0);
  const next = others.map(() => 0);
  next[index] = share;
  if (otherTotal <= 0) {
    const split = distribute(remaining, current.length - 1);
    let cursor = 0;
    for (let item = 0; item < next.length; item += 1) {
      if (item === index) continue;
      next[item] = split[cursor];
      cursor += 1;
    }
    return next;
  }
  const raw = others.map(value => (remaining * value) / otherTotal);
  const scaled = portions(raw, remaining);
  for (let item = 0; item < next.length; item += 1) {
    if (item !== index) next[item] = scaled[item];
  }
  return next;
}
