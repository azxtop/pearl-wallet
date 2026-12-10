import { afterEach, expect, it, vi } from 'vitest';
const { request, post, get } = vi.hoisted(() => ({ request: vi.fn(), post: vi.fn(), get: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, CapacitorHttp: { request, post, get } }));
import * as market from './safetrade';
import { createMarketUsageTracker } from './market-usage';

afterEach(() => vi.unstubAllGlobals());

it('blocks all retired HTTP and WebSocket transports even if a caller still has old account data', async () => {
  const fetch = vi.fn(), websocket = vi.fn();
  vi.stubGlobal('fetch', fetch); vi.stubGlobal('WebSocket', websocket);
  const requests: Promise<unknown>[] = [market.loadMarket('1m'), market.loadMarketOverview(), market.loadMarketCandles('1m'),
    market.loadWprlOverview(), market.loadWprlCandles('1m'), market.loadHyperliquidOverview(), market.loadHyperliquidCandles('1m'),
    market.loadLighterOverview(), market.loadLighterCandles('1m'), market.loadAsterOverview(), market.loadAsterCandles('1m'),
    market.loadGateOverview(), market.loadGateCandles('1m'), market.connectAccount('example-key', 'example-secret'),
    market.loadAccount('old-token'), market.loadPersonalTrades('old-token'), market.accountStreamTicket('old-token'), market.disconnectAccount('old-token')];
  for (const source of ['safetrade', 'hyperliquid', 'lighter', 'aster', 'gate'] as const) {
    requests.push(market.loadFullDepth(source), market.loadTradeHistory(source, {}));
    expect(() => market.openFullDepthStream(source)).toThrow('行情服务已停用');
  }
  const results = await Promise.allSettled(requests);
  expect(results.every((result) => result.status === 'rejected' && result.reason.message === '行情服务已停用')).toBe(true);
  for (const open of [market.openMarketStream, market.openWprlStream, market.openHyperliquidStream, market.openLighterStream, market.openAsterStream, market.openGateStream]) {
    expect(open).toThrow('行情服务已停用');
  }
  expect(() => market.openAccountStream('old-ticket')).toThrow('行情服务已停用');
  for (const transport of [request, post, get, fetch, websocket]) expect(transport).not.toHaveBeenCalled();
});

it('does not initialize or send activity identifiers while Market is retired', () => {
  const saved = { getItem: vi.fn(), setItem: vi.fn() }, report = vi.fn();
  const tracker = createMarketUsageTracker({ native: true, storage: saved, report });
  tracker.enter('wallet'); tracker.enter('setting'); tracker.enter('market');
  expect(saved.getItem).not.toHaveBeenCalled(); expect(saved.setItem).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled();
});
