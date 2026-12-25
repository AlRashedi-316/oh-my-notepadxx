import { afterEach, describe, expect, it, vi } from 'vitest';
import { broadcastRevisionUpdate, subscribeToRevisionUpdates, SYNC_CHANNEL_NAME } from '../../src/lib/workspace-persistence';

type Listener = (event: MessageEvent) => void;

/** Minimal in-memory BroadcastChannel: delivers to every OTHER instance, like the real one. */
class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  onmessage: Listener | null = null;
  closed = false;
  name: string;
  constructor(name: string) { this.name = name; FakeBroadcastChannel.instances.push(this); }
  postMessage(data: unknown) {
    for (const other of FakeBroadcastChannel.instances) {
      if (other !== this && !other.closed && other.name === this.name) other.onmessage?.({ data } as MessageEvent);
    }
  }
  close() { this.closed = true; }
}

describe('Issue 6: cross-window workspace revision sync', () => {
  afterEach(() => { vi.unstubAllGlobals(); FakeBroadcastChannel.instances = []; });

  it('uses the documented channel name', () => {
    expect(SYNC_CHANNEL_NAME).toBe('notepadxx-workspace-sync');
  });

  it('delivers a revision committed by another window', () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const seen: number[] = [];
    const unsubscribe = subscribeToRevisionUpdates((rev) => seen.push(rev));
    // Simulate another window: a foreign channel posting with a different source id.
    const foreign = new FakeBroadcastChannel(SYNC_CHANNEL_NAME);
    foreign.postMessage({ type: 'workspace-revision-updated', revision: 5, source: 'other-window' });
    expect(seen).toEqual([5]);
    unsubscribe();
    foreign.postMessage({ type: 'workspace-revision-updated', revision: 6, source: 'other-window' });
    expect(seen).toEqual([5]);
  });

  it('ignores echoes from this window and malformed messages', () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const seen: number[] = [];
    const unsubscribe = subscribeToRevisionUpdates((rev) => seen.push(rev));
    broadcastRevisionUpdate(7); // own source id -> must be filtered out
    const foreign = new FakeBroadcastChannel(SYNC_CHANNEL_NAME);
    foreign.postMessage({ type: 'something-else', revision: 8, source: 'other' });
    foreign.postMessage({ type: 'workspace-revision-updated', revision: 'nine', source: 'other' });
    foreign.postMessage(null);
    expect(seen).toEqual([]);
    unsubscribe();
  });

  it('is a safe no-op without BroadcastChannel support', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(() => broadcastRevisionUpdate(1)).not.toThrow();
    const unsubscribe = subscribeToRevisionUpdates(() => undefined);
    expect(() => unsubscribe()).not.toThrow();
  });
});
