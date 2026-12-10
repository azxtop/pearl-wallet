import { afterEach, expect, it, vi } from 'vitest';
const { install, native } = vi.hoisted(() => ({ install: vi.fn().mockResolvedValue({ started: true }), native: vi.fn(() => true) }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: native }, registerPlugin: () => ({ install }) }));
import { installUpdate } from './update';
afterEach(() => { install.mockClear(); vi.unstubAllGlobals(); });

it('passes only the GitHub package and its checksum to the native installer', async () => {
  const url = 'https://github.com/azxtop/pearl-wallet/releases/download/v0.2.46/PearlWallet-0.2.46-release.apk';
  await installUpdate(url, 'a'.repeat(64));
  expect(install).toHaveBeenCalledExactlyOnceWith({ url, sha256: 'a'.repeat(64) });
});
