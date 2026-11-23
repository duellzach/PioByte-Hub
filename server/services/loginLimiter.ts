/**
 * Brute-force slowdown for password and guest-PIN logins.
 *
 * Counts FAILED attempts only, and successes reset the key — a classroom (or a
 * competition venue's Wi-Fi) sits behind one public IP, and counting every
 * login per IP locked the whole room out after the tenth student signed in.
 *
 * Two keys are checked per attempt:
 *  - `perKey` (e.g. ip + username): tight, stops guessing one account;
 *  - `perIp`: loose, stops spraying many accounts from one address.
 *
 * In-memory: fine on the single Reserved VM. Expired windows are swept so the
 * maps can't grow without bound.
 */
export interface LimiterOptions {
  perKey: number;
  perIp: number;
  windowMs: number;
}

type Bucket = { count: number; resetAt: number };

export class LoginLimiter {
  private keys = new Map<string, Bucket>();
  private ips = new Map<string, Bucket>();
  private lastSweep = 0;

  constructor(private opts: LimiterOptions, private now: () => number = Date.now) {}

  /** True if another attempt is allowed right now. Does not count anything. */
  allowed(ip: string, key: string): boolean {
    this.sweep();
    return this.count(this.keys, `${ip}|${key}`) < this.opts.perKey
      && this.count(this.ips, ip) < this.opts.perIp;
  }

  recordFailure(ip: string, key: string): void {
    this.bump(this.keys, `${ip}|${key}`);
    this.bump(this.ips, ip);
  }

  /** A successful login clears that account's counter (not the IP's). */
  recordSuccess(ip: string, key: string): void {
    this.keys.delete(`${ip}|${key}`);
  }

  private count(map: Map<string, Bucket>, k: string): number {
    const b = map.get(k);
    if (!b || this.now() > b.resetAt) return 0;
    return b.count;
  }

  private bump(map: Map<string, Bucket>, k: string): void {
    const b = map.get(k);
    if (!b || this.now() > b.resetAt) map.set(k, { count: 1, resetAt: this.now() + this.opts.windowMs });
    else b.count++;
  }

  private sweep(): void {
    const t = this.now();
    if (t - this.lastSweep < 60_000) return;
    this.lastSweep = t;
    for (const map of [this.keys, this.ips]) {
      for (const [k, b] of map) if (t > b.resetAt) map.delete(k);
    }
  }
}
