
// In-Memory Rate Limiting Guard with Proxy IP Resolution
const rateLimitMap = new Map();
// req.ip honours app.set('trust proxy', 1): it takes the address added by our own proxy, not the
// client-supplied left-most X-Forwarded-For entry, which anyone can forge to dodge rate limits.
function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function rateLimit({ windowMs = 60 * 1000, max = 30 } = {}) {
  return (req, res, next) => {
    const ip = getClientIp(req);
    const now = Date.now();
    const entry = rateLimitMap.get(ip) || { count: 0, resetTime: now + windowMs };

    if (now > entry.resetTime) {
      entry.count = 1;
      entry.resetTime = now + windowMs;
    } else {
      entry.count += 1;
    }

    rateLimitMap.set(ip, entry);

    if (entry.count > max) {
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
    }
    next();
  };
}

// Periodic cleanup of expired rate limiter entries
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap.entries()) {
    if (now > entry.resetTime) rateLimitMap.delete(ip);
  }
}, 5 * 60 * 1000);

export { rateLimitMap, getClientIp, rateLimit };
