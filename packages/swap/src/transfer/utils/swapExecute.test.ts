import type { TAssetInfo } from '@paraspell/sdk-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handleSwapExecuteTransferMock = vi.fn();

vi.mock('@paraspell/sdk-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@paraspell/sdk-core')>();
  return {
    ...actual,
    handleSwapExecuteTransfer: (...args: unknown[]) => handleSwapExecuteTransferMock(...args),
  };
});

import { buildSwapExecuteTx } from './swapExecute';

const assetFrom = { symbol: 'DOT', decimals: 10 } as unknown as TAssetInfo;
const assetTo = { symbol: 'USDT', decimals: 6 } as unknown as TAssetInfo;

const buildOptions = (overrides: Record<string, unknown> = {}) =>
  ({
    api: {},
    origin: {
      chain: 'Polkadot',
      assetFrom,
      feeAssetInfo: undefined,
    },
    exchange: {
      chain: 'AssetHubPolkadot',
      apiType: 'GENERIC',
      api: {},
      assetFrom,
      assetTo,
    },
    destination: { chain: 'Astar' },
    currencyTo: assetTo,
    amount: 2000n,
    sender: 'sender',
    recipient: 'recipient',
    ...overrides,
  }) as never;

const buildDex = () =>
  ({
    chain: 'AssetHubPolkadot',
    apiType: 'GENERIC',
    getAmountOut: vi.fn(async () => 1000n),
  }) as never;

describe('buildSwapExecuteTx', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handleSwapExecuteTransferMock.mockImplementation(async (opts: { calculateMinAmountOut: (a: bigint) => Promise<bigint> }) => {
      await opts.calculateMinAmountOut(2000n);
      return { tx: 'mock-tx' };
    });
  });

  it('strips origin for calculateMinAmountOut so DEST_FEE_BUFFER_PCT is not double-deducted', async () => {
    const dex = buildDex();
    const getAmountOut = (dex as { getAmountOut: ReturnType<typeof vi.fn> }).getAmountOut;

    await buildSwapExecuteTx(dex as never, buildOptions());

    expect(getAmountOut).toHaveBeenCalledTimes(2);

    // First call: the upfront amountOut quote keeps options.origin.
    expect(getAmountOut.mock.calls[0]?.[0].origin).toBeDefined();

    // Second call: the execute-path min-amount-out quote must not see origin,
    // because the amount is already net of exact fees.
    const minOutCall = getAmountOut.mock.calls[1]?.[0];
    expect(minOutCall.amount).toBe(2000n);
    expect(minOutCall.origin).toBeUndefined();
  });

  it('quotes the full post-fee amount, not amount shrunk by the dest fee buffer', async () => {
    const dex = buildDex();
    const getAmountOut = (dex as { getAmountOut: ReturnType<typeof vi.fn> }).getAmountOut;

    await buildSwapExecuteTx(dex as never, buildOptions());

    // Regression guard: the amount reaching getAmountOut is the exact amountIn
    // handed to calculateMinAmountOut (2000n), not a padded/shrunk variant.
    expect(getAmountOut.mock.calls[1]?.[0].amount).toBe(2000n);
  });

  it('uses slippage 1 for the fee-estimation amountOut quote', async () => {
    const dex = buildDex();
    const getAmountOut = (dex as { getAmountOut: ReturnType<typeof vi.fn> }).getAmountOut;

    await buildSwapExecuteTx(dex as never, buildOptions(), { feeEstimation: true });

    expect(getAmountOut.mock.calls[0]?.[0].slippagePct).toBe('1');
  });

  it('keeps caller slippagePct for the amountOut quote when not fee-estimating', async () => {
    const dex = buildDex();
    const getAmountOut = (dex as { getAmountOut: ReturnType<typeof vi.fn> }).getAmountOut;

    await buildSwapExecuteTx(
      dex as never,
      buildOptions({ slippagePct: '0.5' } as Record<string, unknown>),
    );

    expect(getAmountOut.mock.calls[0]?.[0].slippagePct).toBe('0.5');
  });
});
