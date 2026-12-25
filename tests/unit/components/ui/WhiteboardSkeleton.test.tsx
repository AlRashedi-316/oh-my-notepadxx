import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { WhiteboardSkeleton } from '@/components/ui/skeletons';

describe('WhiteboardSkeleton: Pure Wireframe & Zero `px` Enforcement', () => {
  it('renders with required accessibility attributes and testid', () => {
    const html = renderToString(<WhiteboardSkeleton />);

    expect(html).toContain('data-testid="whiteboard-skeleton"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading whiteboard..."');
    expect(html).toContain('sr-only');
    expect(html).toContain('Loading Excalidraw whiteboard…');
  });

  it('renders at least 10 child skeleton shimmer elements', () => {
    const html = renderToString(<WhiteboardSkeleton />);
    const shimmerMatches = html.match(/data-slot="skeleton"/g) || [];
    expect(shimmerMatches.length).toBeGreaterThanOrEqual(10);
  });

  it('strictly complies with the Zero `px` Hard Rule (0 occurrences of px in HTML)', () => {
    const html = renderToString(<WhiteboardSkeleton />);

    // Zero-px rule regex assertion
    const pxMatches = html.match(/\b[0-9]+px\b/g) || [];
    expect(pxMatches).toHaveLength(0);
  });

  it('merges custom className without breaking layout classes', () => {
    const html = renderToString(<WhiteboardSkeleton className="custom-test-class" />);
    expect(html).toContain('custom-test-class');
    expect(html).toContain('h-full w-full');
  });
});
