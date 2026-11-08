// "18/24" -> 18, "17.5 / 20" -> 17.5, "—" -> null
function parseAwardedScore(display) {
  const m = String(display ?? '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

export { parseAwardedScore };
