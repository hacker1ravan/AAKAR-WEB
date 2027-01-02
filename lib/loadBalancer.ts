export type UpstreamNode<T> = {
  id: string;
  target: T;
  weight?: number;
  healthy: boolean;
  ewmaLatencyMs: number;
  activeRequests: number;
  consecutiveFailures: number;
  cooldownUntilMs: number;
};

export type PoolSnapshot = {
  pool: string;
  nodes: Array<{
    id: string;
    healthy: boolean;
    ewmaLatencyMs: number;
    activeRequests: number;
    consecutiveFailures: number;
  }>;
};

const g = globalThis as unknown as {
  __aakarPools?: Map<string, LoadBalancedPool<any>>;
};

function registry(): Map<string, LoadBalancedPool<any>> {
  if (!g.__aakarPools) g.__aakarPools = new Map();
  return g.__aakarPools;
}

// Least-loaded + EWMA latency-weighted round-robin load balancer for DB read replicas & upstream providers.
export class LoadBalancedPool<T> {
  readonly name: string;
  private readonly nodes: UpstreamNode<T>[];
  private cursor = 0;

  constructor(name: string, entries: Array<{ id: string; target: T; weight?: number }>) {
    this.name = name;
    this.nodes = entries.map((e) => ({
      id: e.id,
      target: e.target,
      weight: Math.max(1, e.weight ?? 1),
      healthy: true,
      ewmaLatencyMs: 10,
      activeRequests: 0,
      consecutiveFailures: 0,
      cooldownUntilMs: 0,
    }));
    registry().set(name, this);
  }

  private availableNodes(): UpstreamNode<T>[] {
    const now = Date.now();
    const healthy = this.nodes.filter((n) => {
      if (n.healthy) return true;
      if (n.cooldownUntilMs > 0 && now >= n.cooldownUntilMs) {
        n.healthy = true;
        n.cooldownUntilMs = 0;
        return true;
      }
      return false;
    });
    return healthy.length ? healthy : this.nodes;
  }

  pick(): UpstreamNode<T> {
    const pool = this.availableNodes();
    if (pool.length === 1) return pool[0];

    // Pick lowest effective load score: (activeRequests + 1) * ewmaLatencyMs / weight, rotating cursor to break ties
    let best = pool[this.cursor % pool.length];
    let bestScore = ((best.activeRequests + 1) * Math.max(1, best.ewmaLatencyMs)) / (best.weight ?? 1);

    for (let i = 1; i < pool.length; i++) {
      const cand = pool[(this.cursor + i) % pool.length];
      const score = ((cand.activeRequests + 1) * Math.max(1, cand.ewmaLatencyMs)) / (cand.weight ?? 1);
      if (score < bestScore) {
        best = cand;
        bestScore = score;
      }
    }
    this.cursor = (this.cursor + 1) % pool.length;
    return best;
  }

  async execute<R>(fn: (target: T, nodeId: string) => Promise<R>): Promise<R> {
    const node = this.pick();
    node.activeRequests += 1;
    const start = Date.now();
    try {
      const res = await fn(node.target, node.id);
      const elapsed = Math.max(1, Date.now() - start);
      node.ewmaLatencyMs = Number((node.ewmaLatencyMs * 0.7 + elapsed * 0.3).toFixed(1));
      node.consecutiveFailures = 0;
      node.healthy = true;
      node.cooldownUntilMs = 0;
      return res;
    } catch (err) {
      node.consecutiveFailures += 1;
      if (node.consecutiveFailures >= 3) {
        node.healthy = false;
        node.cooldownUntilMs = Date.now() + 20_000;
      }
      throw err;
    } finally {
      node.activeRequests = Math.max(0, node.activeRequests - 1);
    }
  }

  snapshot(): PoolSnapshot {
    return {
      pool: this.name,
      nodes: this.nodes.map((n) => ({
        id: n.id,
        healthy: n.healthy || (n.cooldownUntilMs > 0 && Date.now() >= n.cooldownUntilMs),
        ewmaLatencyMs: n.ewmaLatencyMs,
        activeRequests: n.activeRequests,
        consecutiveFailures: n.consecutiveFailures,
      })),
    };
  }
}

export function getLoadBalancerSnapshots(): PoolSnapshot[] {
  return [...registry().values()].map((p) => p.snapshot());
}
