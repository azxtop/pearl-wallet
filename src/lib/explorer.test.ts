import { afterEach, describe, expect, it, vi } from "vitest";
import { grains, probeWalletExplorer, scanWalletExplorer } from "./explorer";

const addresses = [
  "prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74",
  "prl1pyx3nlscz8rvsxqhcjtyqt2g5szuk9ss7m5saszu3afwwhvn9zp2sz62rhm",
];
const txid = "a".repeat(64);

afterEach(() => vi.unstubAllGlobals());

describe("Pearlchain fallback", () => {
  it("reads beyond 1,000 transactions using the explorer's actual page count", async () => {
    const requestedPages: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      let body: unknown;
      if (url.endsWith('/scan')) body = { results: [{ address: addresses[0], used: true, balance: '1003', utxos: [{ txid, vout: 0, value: '1003', blockHeight: 1 }] }] };
      else if (url.includes('pearlresearch.ai')) body = { unconfirmedTxs: 0 };
      else {
        const page = Number(new URL(url).searchParams.get('page'));
        requestedPages.push(page);
        body = { txTotal: 1003, page, pageSize: 50, transactions: Array.from({ length: Math.min(50, 1003 - page * 50) }, (_, index) => {
          const id = page * 50 + index + 1;
          return { txid: id.toString(16).padStart(64, '0'), net: '1', time: id, confirmed: true };
        }) };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const result = await scanWalletExplorer([addresses[0]!]);
    expect(result.partial).toBe(false);
    expect(result.activities).toHaveLength(1003);
    expect(result.activities.some((item) => item.txid === (1003).toString(16).padStart(64, '0'))).toBe(true);
    expect(requestedPages).toEqual(Array.from({ length: 21 }, (_, index) => index));
  });

  it("stops a repeated page without double-counting transactions or calling the history complete", async () => {
    const requestedPages: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      let body: unknown;
      if (url.endsWith('/scan')) body = { results: [{ address: addresses[0], used: true, balance: '1003', utxos: [{ txid, vout: 0, value: '1003', blockHeight: 1 }] }] };
      else if (url.includes('pearlresearch.ai')) body = { unconfirmedTxs: 0 };
      else {
        requestedPages.push(Number(new URL(url).searchParams.get('page')));
        body = { txTotal: 1003, transactions: [{ txid, net: '1', time: 1, confirmed: true }] };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const result = await scanWalletExplorer([addresses[0]!]);
    expect(result.partial).toBe(true);
    expect(result.activities).toMatchObject([{ txid, deltaGrains: 1n }]);
    expect(requestedPages).toEqual([0, 1]);
  });

  it("detects a changed UTXO even when the balance stays the same", async () => {
    let currentTxid = "a".repeat(64);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [{
      address: addresses[0], used: true, balance: "100", utxos: [{ txid: currentTxid, vout: 0, value: "100", blockHeight: 1 }],
    }] }), { status: 200 })));
    const before = await probeWalletExplorer([addresses[0]!]);
    currentTxid = "b".repeat(64);
    const after = await probeWalletExplorer([addresses[0]!]);
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it("combines UTXOs and a transaction affecting two owned addresses", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = url.endsWith("/scan")
        ? { results: addresses.map((address, index) => ({ address, used: true, balance: index ? "30" : "70", utxos: [{ txid, vout: index, value: index ? "30" : "70" }] })) }
        : { txTotal: 1, transactions: [{ txid, net: url.includes(addresses[0]!) ? "70" : "30", time: 100, confirmed: true }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const snapshot = await scanWalletExplorer(addresses);
    expect(snapshot.balanceGrains).toBe(100n);
    expect(snapshot.utxos.map((item) => item.poolIndex)).toEqual([0, 1]);
    expect(snapshot.activities).toHaveLength(1);
    expect(snapshot.activities[0]!.deltaGrains).toBe(100n);
    expect(snapshot.partial).toBe(false);
  });

  it("rejects imprecise numeric amounts", () => {
    expect(() => grains(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });

  it("loads history when a funded address is incorrectly marked unused", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.endsWith("/scan")
        ? { results: addresses.map((address, index) => ({ address, used: false, balance: index ? "0" : "1000000", utxos: index ? [] : [{ txid, vout: 0, value: "1000000" }] })) }
        : { txTotal: 1, transactions: [{ txid, net: "1000000", time: 100, confirmed: true }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const snapshot = await scanWalletExplorer(addresses);
    expect(calls.some((url) => url.includes(`/address/${addresses[0]}`))).toBe(true);
    expect(snapshot.activities[0]?.deltaGrains).toBe(1000000n);
  });

  it("shows a pending incoming transaction without treating its UTXO as spendable", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = url.endsWith("/scan")
        ? { results: [{ address: addresses[0], used: true, balance: "1000000", utxos: [{ txid, vout: 0, value: "1000000", blockHeight: 0 }] }] }
        : url.includes("/address/")
          ? { txTotal: 0, transactions: [] }
          : { txid, confirmations: null, blockTime: null, vin: [{ address: "outside", value: "1000000" }], vout: [{ address: addresses[0], value: "1000000" }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const snapshot = await scanWalletExplorer([addresses[0]!]);
    expect(snapshot.balanceGrains).toBe(1000000n);
    expect(snapshot.pendingGrains).toBe(1000000n);
    expect(snapshot.pendingOutputs).toEqual([{ txid, vout: 0, valueGrains: 1000000n }]);
    expect(snapshot.utxos).toHaveLength(0);
    expect(snapshot.activities).toMatchObject([{ txid, deltaGrains: 1000000n, confirmations: 0 }]);
    expect(snapshot.partial).toBe(false);
  });

  it("finds a pending outgoing transaction on PearlResearch after Pearlchain drops the spent UTXOs", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = url.endsWith("/scan")
        ? { results: [{ address: addresses[0], used: true, balance: "0", utxos: [] }] }
        : url.includes("pearlresearch.ai") && url.includes("details=basic")
          ? { unconfirmedTxs: 1 }
          : url.includes("pearlresearch.ai")
            ? { transactions: [{ txid, confirmations: 0, blockTime: 123,
              vin: [{ addresses: [addresses[0]], value: "3206833008" }],
              vout: [{ addresses: [addresses[1]], value: "3206832723" }] }] }
            : { txTotal: 0, transactions: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const snapshot = await scanWalletExplorer([addresses[0]!]);
    expect(snapshot.balanceGrains).toBe(0n);
    expect(snapshot.activities).toMatchObject([{ txid, deltaGrains: -3206833008n, confirmations: 0 }]);
  });
});
