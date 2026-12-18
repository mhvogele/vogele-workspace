// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAction } from '../src';

describe('useAction', () => {
  it('G-14: ein Doppelklick löst die Aktion nur einmal aus', async () => {
    let calls = 0;
    let release!: () => void;
    const { result } = renderHook(() =>
      useAction(
        () =>
          new Promise<void>((r) => {
            calls++;
            release = r;
          })
      )
    );
    let first!: Promise<unknown>;
    act(() => {
      first = result.current.run();
      void result.current.run();
    });
    expect(calls).toBe(1);
    await act(async () => {
      release();
      await first;
    });
    expect(result.current.busy).toBe(false);
    act(() => {
      void result.current.run();
    });
    expect(calls).toBe(2);
  });
});
