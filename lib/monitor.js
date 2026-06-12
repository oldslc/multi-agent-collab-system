const store = require('./store');

class AgentMonitor {
  constructor() {
    this.activeTimers = new Map(); // track ongoing calls
  }

  startCall(agentId, callId) {
    this.activeTimers.set(callId || `${agentId}-${Date.now()}`, {
      agentId,
      startTime: Date.now(),
    });
  }

  endCall(callId, tokens = 0) {
    const timer = this.activeTimers.get(callId);
    if (!timer) return null;

    const responseTime = (Date.now() - timer.startTime) / 1000; // seconds
    const cost = this.calculateCost(timer.agentId, tokens);
    store.recordMetric(timer.agentId, tokens, responseTime, cost);
    this.activeTimers.delete(callId);

    return { agentId: timer.agentId, tokens, responseTime, cost };
  }

  calculateCost(agentId, tokens) {
    // Rough cost estimation per 1K tokens
    const costPerK = {
      hermes: 0.003,
      claude: 0.015,
      codex: 0.002,
      opencode: 0.002,
    };
    return ((costPerK[agentId] || 0.003) * tokens) / 1000;
  }

  recordActivity(agentId, tokens = 0, responseTime = 0) {
    const cost = this.calculateCost(agentId, tokens);
    store.recordMetric(agentId, tokens, responseTime, cost);
  }

  getMetrics() {
    const allMetrics = store.getAllMetrics();
    const totalCalls = allMetrics.reduce((s, m) => s + m.totalCalls, 0);
    const totalTokens = allMetrics.reduce((s, m) => s + m.totalTokens, 0);
    const avgResponseTime = store.getAvgResponseTime();
    const todayCost = store.getTodayCost();

    const recentEvents = store.getRecentEvents(20);
    const responseTimeHistory = recentEvents
      .map(e => ({ time: e.ts, value: e.responseTime }))
      .reverse();

    return {
      totalCalls,
      totalTokens,
      avgResponseTime: Math.round(avgResponseTime * 100) / 100,
      todayCost: Math.round(todayCost * 10000) / 10000,
      responseTimeHistory,
      perAgent: allMetrics.map(m => ({
        agentId: m.agentId,
        calls: m.totalCalls,
        tokens: m.totalTokens,
        avgTime: m.callCount > 0 ? Math.round((m.totalResponseTime / m.callCount) * 100) / 100 : 0,
      })),
    };
  }
}

module.exports = AgentMonitor;
