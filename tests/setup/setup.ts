if (typeof navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'node' },
    writable: true,
    configurable: true,
  });
}

if (typeof window !== 'undefined') {
  const win = window as unknown as { CSSStyleSheet?: typeof CSSStyleSheet };
  if (typeof globalThis.CSSStyleSheet === 'undefined' && win.CSSStyleSheet) {
    globalThis.CSSStyleSheet = win.CSSStyleSheet;
  }
}

if (typeof SVGElement !== 'undefined') {
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    value: function () {
      return {
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        top: 0,
        left: 0,
        right: 100,
        bottom: 50,
        toJSON: () => {},
      };
    },
    writable: true,
    configurable: true,
  });

  Object.defineProperty(SVGElement.prototype, 'getComputedTextLength', {
    value: function () {
      return (this.textContent || '').length * 8;
    },
    writable: true,
    configurable: true,
  });
}

if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: () => ({
      filter: '',
      fillRect: () => {},
      clearRect: () => {},
      getImageData: () => ({ data: [] }),
      putImageData: () => {},
      createImageData: () => [],
      setTransform: () => {},
      drawImage: () => {},
      save: () => {},
      fillText: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      bezierCurveTo: () => {},
      quadraticCurveTo: () => {},
      closePath: () => {},
      stroke: () => {},
      translate: () => {},
      scale: () => {},
      rotate: () => {},
      arc: () => {},
      fill: () => {},
      measureText: () => ({ width: 50, height: 20 }),
      transform: () => {},
      rect: () => {},
      clip: () => {},
    }),
    writable: true,
    configurable: true,
  });

  HTMLCanvasElement.prototype.toBlob = function (cb: (blob: Blob | null) => void, type: string = 'image/png') {
    setTimeout(() => {
      cb(new Blob(['mock-png-data'], { type }));
    }, 0);
  };
}

if (typeof globalThis.FontFace === 'undefined') {
  Object.defineProperty(globalThis, 'FontFace', {
    value: class FontFace {
      family: string;
      source: string;
      descriptors?: Record<string, unknown>;
      status: string = 'loaded';
      constructor(family: string, source: string, descriptors?: Record<string, unknown>) {
        this.family = family;
        this.source = source;
        this.descriptors = descriptors;
      }
      load() {
        return Promise.resolve(this);
      }
    },
    writable: true,
    configurable: true,
  });
}

if (typeof document !== 'undefined' && !('fonts' in document)) {
  Object.defineProperty(document, 'fonts', {
    value: {
      add: () => {},
      has: () => false,
      load: () => Promise.resolve([]),
      entries: () => [],
      forEach: () => {},
      [Symbol.iterator]: function* () {},
    },
    writable: true,
    configurable: true,
  });
}

if (typeof globalThis.IntersectionObserver === 'undefined') {
  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null = null;
    readonly rootMargin: string = '';
    readonly thresholds: ReadonlyArray<number> = [];
    private callback: IntersectionObserverCallback;

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.callback = callback;
      this.root = options?.root ?? null;
      this.rootMargin = options?.rootMargin ?? '';
      this.thresholds = Array.isArray(options?.threshold)
        ? options.threshold
        : typeof options?.threshold === 'number'
          ? [options.threshold]
          : [0];
    }

    observe(target: Element): void {
      setTimeout(() => {
        this.callback(
          [
            {
              target,
              isIntersecting: true,
              intersectionRatio: 1,
              boundingClientRect: target.getBoundingClientRect(),
              intersectionRect: target.getBoundingClientRect(),
              rootBounds: null,
              time: Date.now(),
            },
          ],
          this
        );
      }, 0);
    }

    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  Object.defineProperty(globalThis, 'IntersectionObserver', {
    value: MockIntersectionObserver,
    writable: true,
    configurable: true,
  });
}
