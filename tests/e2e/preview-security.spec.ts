import { test, expect, type FrameLocator, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { createSocket, type Socket } from 'node:dgram';
import { HTML_SCROLL_BRIDGE } from '../../src/lib/preview-policy';

// Only loopback fixtures. Observe requests before navigation, and receipts separately.
let server: Server;
let origin: string;
const receipts: string[] = [];
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    receipts.push(req.url || '/');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    if (req.url?.includes('image')) {
      res.setHeader('Content-Type', 'image/png');
      res.end(Buffer.from(pixel, 'base64'));
    } else if (req.url === '/style') {
      res.setHeader('Content-Type', 'text/css');
      res.end('body { color: rgb(1, 2, 3); }');
    } else if (req.url === '/script') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end('document.body.dataset.externalScript = "works";');
    } else res.end('controlled resource');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture failed to bind');
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())); });
test.beforeEach(async ({ context, page }, testInfo) => {
  receipts.length = 0;
  const requests: string[] = [];
  const failures: string[] = [];
  const errors: string[] = [];
  context.on('request', (request) => requests.push(request.url()));
  context.on('requestfailed', (request) => failures.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on('pageerror', (error) => { if (error.message !== 'Canceled') errors.push(error.message); });
  page.on('console', (msg) => console.log('PREVIEW CONSOLE:', msg.type(), msg.text()));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) await route.continue();
    else { errors.push(`Unexpected nonlocal request: ${url}`); await route.abort(); }
  });
  // Attach evidence even when assertions fail; policy violation console messages are expected.
  await testInfo.attach('network-evidence', { body: Buffer.from('Monitoring installed before navigation; final events attached by afterEach.'), contentType: 'text/plain' });
  (page as Page & { previewEvidence?: object }).previewEvidence = { requests, failures, errors, receipts };
});
test.afterEach(async ({ page }, testInfo) => {
  const evidence = (page as Page & { previewEvidence?: { errors: string[] } }).previewEvidence;
  await testInfo.attach('preview-network-events', { body: Buffer.from(JSON.stringify(evidence, null, 2)), contentType: 'application/json' });
  expect(evidence?.errors || []).toEqual([]);
});

async function openPreview(page: Page, name: string, content: string) {
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('hidden-file-input').setInputFiles({ name, mimeType: name.endsWith('.html') ? 'text/html' : 'text/markdown', buffer: Buffer.from(content) });
  await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText(name);
  await page.getByTestId('pane-a-preview-btn').click();
}

test('static HTML blocks document scripts/handlers/resources; scripts/modals/parent isolation remain behind trusted opt-in', async ({ page }) => {
  let dialogs = 0;
  page.on('dialog', async (dialog) => { dialogs++; await dialog.dismiss(); });
  const html = `<base href="${origin}/"><meta http-equiv="Content-Security-Policy" content="default-src * 'unsafe-inline'">
    <meta http-equiv="refresh" content="0;url=${origin}/refresh"><link rel="preconnect" href="${origin}"><link rel="prefetch" href="${origin}/prefetch">
    <link rel="stylesheet" href="${origin}/style"><style>@import '${origin}/import'; body{background:url(${origin}/css-image)}</style>
    <img src="${origin}/image" srcset="${origin}/srcset-image 1x" onerror="fetch('${origin}/handler')"><picture><source srcset="${origin}/picture-image"><img src="data:image/png;base64,${pixel}"></picture>
    <svg><image href="${origin}/svg-image"/></svg><iframe src="${origin}/nested"></iframe><object data="${origin}/object"></object>
    <script src="${origin}/script"></script><form action="${origin}/form" method="post"></form>
    <script>
      document.body.dataset.inline='works';
      alert('Controlled local modal');
      try { parent.localStorage.setItem('preview-pwned','yes'); } catch { document.body.dataset.isolated='yes'; }
      fetch('${origin}/fetch').catch(()=>{});
      try { const x=new XMLHttpRequest(); x.open('GET','${origin}/xhr'); x.send(); } catch {}
      try { navigator.sendBeacon('${origin}/beacon','x'); } catch {}
      try { new WebSocket('${origin.replace('http:', 'ws:')}/socket'); } catch {}
      try { const e=new EventSource('${origin}/events'); e.onerror=()=>e.close(); } catch {}
      try { new Worker('${origin}/worker'); } catch {}
      document.querySelector('form').submit();
    </script>`;
  await openPreview(page, 'policy.html', html);
  const iframe = page.getByTestId('html-preview').locator('iframe');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-modals allow-popups');
  const body = iframe.contentFrame().locator('body');
  await expect(body).not.toHaveAttribute('data-inline');
  await expect(iframe.contentFrame().locator('script')).toHaveCount(1);
  expect(await iframe.contentFrame().locator('script').textContent()).toBe(HTML_SCROLL_BRIDGE);
  await expect(iframe.contentFrame().locator('[onerror], [nonce]')).toHaveCount(0);
  expect(dialogs).toBe(0);
  await expect.poll(() => receipts).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('preview-pwned'))).toBeNull();
  await expect(iframe.contentFrame().locator('head meta').first()).toHaveAttribute('http-equiv', 'Content-Security-Policy');
  await expect(iframe.contentFrame().locator('base, meta[http-equiv="refresh"], link[rel="prefetch"]')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Trust this HTML: enable scripts and external resources' }).check();
  const trustedBody = page.getByTestId('html-preview').locator('iframe').contentFrame().locator('body');
  await expect(trustedBody).toHaveAttribute('data-inline', 'works');
  await expect(trustedBody).toHaveAttribute('data-isolated', 'yes');
  expect(dialogs).toBe(1);
});

test('HTML opt-in loads controlled resources; revocation regenerates deny policy', async ({ page }) => {
  await openPreview(page, 'consent.html', `<link rel="stylesheet" href="${origin}/style"><img src="${origin}/image"><script>fetch('${origin}/fetch').catch(()=>{});</script><script src="${origin}/script"></script>`);
  const preview = page.getByTestId('html-preview');
  const consent = preview.getByRole('checkbox', { name: 'Trust this HTML: enable scripts and external resources' });
  await expect(consent).not.toBeChecked();
  expect(receipts).toEqual([]);
  await consent.check();
  for (const path of ['/style', '/image', '/fetch', '/script']) await expect.poll(() => receipts.includes(path)).toBe(true);
  await expect(preview.locator('iframe').contentFrame().locator('body')).toHaveAttribute('data-external-script', 'works');
  receipts.length = 0;
  await consent.uncheck();
  await expect(preview.locator('iframe').contentFrame().locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /script-src 'sha256-/);
  expect(receipts).toEqual([]);
});

test('trusted inline scripts and modals still work offline; malformed static markup remains usable', async ({ page, context }) => {
  let dialogs = 0;
  page.on('dialog', async (dialog) => { dialogs++; await dialog.dismiss(); });
  await openPreview(page, 'offline-script.html', '<h1>Locally repaired markup<div><b>Visible text<script>document.body.dataset.local="works";alert("Offline local modal");</script>');
  const preview = page.getByTestId('html-preview');
  await expect(preview.locator('iframe').contentFrame().getByText('Visible text')).toBeVisible();
  await expect(preview.getByRole('status')).toContainText('browser repairs malformed HTML');
  await expect(preview.locator('iframe').contentFrame().locator('body')).not.toHaveAttribute('data-local');
  await context.setOffline(true);
  await preview.getByRole('checkbox', { name: 'Trust this HTML: enable scripts and external resources' }).check();
  await expect(preview.locator('iframe').contentFrame().locator('body')).toHaveAttribute('data-local', 'works');
  expect(dialogs).toBe(1);
  await expect(preview.getByRole('status')).toContainText('WebRTC operates outside Content Security Policy controls');
  expect(receipts).toEqual([]);
});

test('immutable default HTML bridge preserves bidirectional real-div scroll synchronization', async ({ page }) => {
  const content = `<main style="height:5000px">\n${Array.from({ length: 300 }, (_, index) => `<p>Line ${index}</p>`).join('\n')}\n</main>\n<script>throw new Error("must not run")</script>`;
  await openPreview(page, 'scroll.html', content);
  const preview = page.getByTestId('html-preview');
  const proxy = preview.getByTestId('html-preview-scroll-proxy');
  await expect.poll(() => proxy.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(1000);
  await proxy.evaluate((element) => { element.scrollTop = (element.scrollHeight - element.clientHeight) / 2; });
  await expect.poll(() => preview.locator('iframe').contentFrame().locator('html').evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  await preview.locator('iframe').contentFrame().locator('html').evaluate(() => window.scrollTo(0, 100));
  await expect.poll(() => proxy.evaluate((element) => element.scrollTop)).toBeCloseTo(100, 0);
  // The existing App contract consumes the same real-div proxy in source + side-preview mode.
  await page.getByTestId('pane-a-preview-btn').click();
  await page.getByTestId('pane-a-preview-side-btn').click();
  const sidePreview = page.getByTestId('editor-pane-b').getByTestId('html-preview');
  const sideProxy = sidePreview.getByTestId('html-preview-scroll-proxy');
  await expect.poll(() => sideProxy.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(1000);
  await page.waitForTimeout(150);
  const source = page.getByTestId('editor-pane-a').locator('.monaco-editor');
  await expect(source).toBeVisible();
  await source.hover();
  await page.mouse.wheel(0, 1200);
  const sideIframe = sidePreview.locator('iframe');
  await expect.poll(() => sideIframe.contentFrame().locator('html').evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const firstVisibleLine = await source.locator('.view-line').first().textContent();
  let scrollOffset = 0;
  await expect.poll(async () => {
    scrollOffset = 1 - scrollOffset;
    await sideIframe.contentFrame().locator('html').evaluate((_element, offset) => window.scrollTo(0, document.documentElement.scrollHeight / 2 + offset), scrollOffset);
    return source.locator('.view-line').first().textContent();
  }).not.toBe(firstVisibleLine);
  expect(receipts).toEqual([]);
});

test('production Markdown DOMPurify filters automatic loads/XSS and preserves safe embedded SVG/raster images', async ({ page }) => {
  const safeSvg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path fill="red" d="M0 0h8v8H0z"/></svg>')}`;
  const hostileSvg = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" onload="window.previewPwned=1"><image href="${origin}/embedded-svg-image"/><style>@import '${origin}/svg-import';</style><path style="fill:u\\72l(${origin}/escaped-css)" d="M0 0h8v8H0z"/></svg>`)}`;
  await openPreview(page, 'sanitizer.md', `# Sanitized\n![pixel](data:image/png;base64,${pixel})\n<img src="${safeSvg}" alt="safe-svg">\n<img src="${hostileSvg}" alt="sanitized-svg">\n![remote](${origin}/image)\n![disk](./image.png)\n[external](${origin}/navigation)\n[fragment](#sanitized)\n<img srcset="${origin}/srcset-image 1x" onerror="window.previewPwned=1">\n<script>window.previewPwned=1</script><svg onload="window.previewPwned=1"><image href="${origin}/svg-image"/></svg>`);
  const preview = page.getByTestId('markdown-preview');
  await expect(preview.locator('img[alt="pixel"]')).toHaveAttribute('src', /^data:image\/png/);
  await expect(preview.locator('img[alt="safe-svg"]')).toHaveAttribute('src', /^data:image\/svg\+xml,/);
  const svgSrc = await preview.locator('img[alt="sanitized-svg"]').getAttribute('src');
  const decodedSvg = decodeURIComponent(svgSrc?.split(',').slice(1).join(',') || '');
  expect(decodedSvg).toContain('<svg');
  expect(decodedSvg).not.toContain(origin);
  expect(decodedSvg).not.toContain('onload');
  await expect(preview.locator('img[alt="remote"]')).not.toHaveAttribute('src');
  await expect(preview.locator('img[alt="disk"]')).not.toHaveAttribute('src');
  await expect(preview.getByText('external', { exact: true })).not.toHaveAttribute('href');
  expect(receipts).toEqual([]);
  expect(await page.evaluate(() => (window as Window & { previewPwned?: number }).previewPwned)).toBeUndefined();
  const consent = preview.getByRole('checkbox', { name: 'Allow external document resources' });
  await consent.check();
  await expect.poll(() => receipts.includes('/image')).toBe(true);
  await expect(preview.getByText('external', { exact: true })).toHaveAttribute('href', `${origin}/navigation`);
  await expect(preview.locator('img[alt="disk"]')).not.toHaveAttribute('src');
  await expect(preview.locator('[onerror], [onload], script, foreignObject')).toHaveCount(0);
  await consent.uncheck();
  await expect(preview.locator('img[alt="remote"]')).not.toHaveAttribute('src');
});

const diagrams = [
  'flowchart TD\n A[Local Alpha]-->B[Local Beta]',
  'sequenceDiagram\n Alice->>Bob: Local greeting',
  'classDiagram\n class LocalClass {\n +run()\n }',
  'stateDiagram-v2\n [*]-->LocalState\n LocalState-->[*]',
  'erDiagram\n LOCAL_CUSTOMER ||--o{ LOCAL_ORDER : places',
  'gantt\n title Local schedule\n dateFormat YYYY-MM-DD\n section Tasks\n Local task :a1, 2026-10-07, 1d',
  'pie title Local pie\n "Local A" : 40\n "Local B" : 60',
  'mindmap\n root((Local root))\n   Local child',
];

test('Markdown fixed-position utility classes cannot cover app controls or resource consent', async ({ page }) => {
  await openPreview(page, 'geometry.md', '<div class="fixed inset-0 z-50 bg-red-500">Untrusted overlay</div>\n\n```js\nconst localCode = 1;\n```\n\n```mermaid\nflowchart TD\n A[Contained Alpha]-->B[Contained Beta]\n```');
  const preview = page.getByTestId('markdown-preview');
  const body = preview.locator('.markdown-body').first();
  await expect(body).toHaveCSS('contain', 'layout paint');
  await expect(body).toHaveCSS('isolation', 'isolate');
  const consent = preview.getByRole('checkbox', { name: 'Allow external document resources' });
  const consentBox = await consent.boundingBox();
  expect(consentBox).not.toBeNull();
  expect(await consent.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === element;
  })).toBe(true);
  await consent.check();
  await expect(consent).toBeChecked();
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(1, { timeout: 20000 });
  const diagramSvg = preview.locator('.mermaid-diagram-container svg, [data-testid="mermaid-viewport"] svg');
  await expect(diagramSvg).toBeVisible();
  await expect(diagramSvg).toContainText('Contained Alpha');
  await expect(preview.locator('pre code')).toContainText('localCode');
  // A real hit-target outside the body must remain reachable, not merely visually present.
  await page.getByTestId('pane-a-preview-btn').click();
  await expect(page.getByTestId('editor-pane-a').locator('.monaco-editor')).toBeVisible();
  expect(receipts).toEqual([]);
});
test('strict Mermaid retains eight legitimate diagram families and sanitized fragment markers', async ({ page }) => {
  test.setTimeout(60000);
  await openPreview(page, 'diagrams.md', diagrams.map((code) => `\`\`\`mermaid\n${code}\n\`\`\``).join('\n\n'));
  const preview = page.getByTestId('markdown-preview');
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(diagrams.length, { timeout: 45000 });
  const diagramSvgs = preview.locator('.mermaid-container svg:not(.mermaid-toolbar svg), [data-testid="mermaid-viewport"] svg');
  await expect(diagramSvgs).toHaveCount(diagrams.length);
  await expect(preview.locator('[data-mermaid-error]')).toHaveCount(0);
  await expect(preview.locator('svg script, svg foreignObject, svg a, svg image')).toHaveCount(0);
  expect(await diagramSvgs.first().textContent()).toContain('Local Alpha');
  expect(await diagramSvgs.first().locator('[marker-end]').first().getAttribute('marker-end')).toMatch(/^url\(#/);
  expect(receipts).toEqual([]);
  // Consent changes with identical source must not erase/skip async diagrams.
  await preview.getByRole('checkbox', { name: 'Allow external document resources' }).check();
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(diagrams.length, { timeout: 45000 });
  await page.getByTestId('pane-a-wrap-btn').click();
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(diagrams.length);
  await preview.getByRole('checkbox', { name: 'Allow external document resources' }).uncheck();
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(diagrams.length, { timeout: 45000 });
  await expect(preview.locator('[data-mermaid-error]')).toHaveCount(0);
});

test('Mermaid document config cannot enable loose HTML labels/callbacks; malformed input remains diagnosable', async ({ page }) => {
  await openPreview(page, 'hostile.md', `\`\`\`mermaid\n%%{init: {"securityLevel":"loose", "htmlLabels":true, "themeCSS":"@import '${origin}/mermaid-import';"}}%%\nflowchart TD\n A[Safe label]-->B[Another label]\n click A "${origin}/navigation"\n\`\`\`\n\n\`\`\`mermaid\nnot a diagram\n\`\`\``);
  const preview = page.getByTestId('markdown-preview');
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(1, { timeout: 20000 });
  await expect(preview.locator('[data-mermaid-error]')).toHaveCount(1);
  await expect(preview.locator('svg a, svg foreignObject, svg script')).toHaveCount(0);
  expect(receipts).toEqual([]);
});

test('parent frame policy blocks HTML script self-navigation without disabling inline execution', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('message', (event) => {
      const iframe = document.querySelector<HTMLIFrameElement>('[data-testid="html-preview"] iframe');
      if (event.source !== iframe?.contentWindow || event.data?.type !== 'controlled-navigation') return;
      (window as Window & { controlledNavigation?: { inline: string; readyState: string } }).controlledNavigation = event.data;
    });
    document.addEventListener('securitypolicyviolation', (event) => {
      if (!event.isTrusted || event.effectiveDirective !== 'frame-src') return;
      (window as Window & { controlledNavigationBlock?: string }).controlledNavigationBlock = event.blockedURI;
    });
  });
  await openPreview(page, 'navigation.html', `<script>addEventListener('DOMContentLoaded',()=>{document.body.dataset.inline='works';parent.postMessage({type:'controlled-navigation',inline:document.body.dataset.inline,readyState:document.readyState},'*');location='${origin}/navigation';});</script>`);
  await page.getByRole('checkbox', { name: 'Trust this HTML: enable scripts and external resources' }).check();
  // Chromium may replace the denied document with an error page; inspect the
  // source-verified, pre-navigation execution receipt, not the destroyed body's dataset.
  await expect.poll(() => page.evaluate(() => (window as Window & { controlledNavigation?: { inline: string } }).controlledNavigation?.inline)).toBe('works');
  await expect.poll(() => page.evaluate(() => (window as Window & { controlledNavigation?: { readyState: string } }).controlledNavigation?.readyState)).toMatch(/^(interactive|complete)$/);
  await expect.poll(() => page.evaluate(() => (window as Window & { controlledNavigationBlock?: string }).controlledNavigationBlock)).toMatch(new RegExp(`^${origin}(/navigation)?/?$`));
  expect(receipts).toEqual([]);
});

test('document identity switch resets ephemeral consent (A integration contract)', async ({ page }) => {
  await openPreview(page, 'first.md', `![one](${origin}/first-image)`);
  await page.getByRole('checkbox', { name: 'Allow external document resources' }).check();
  await page.getByTestId('hidden-file-input').setInputFiles({ name: 'second.md', mimeType: 'text/markdown', buffer: Buffer.from(`![two](${origin}/second-image)`) });
  if (!(await page.getByTestId('markdown-preview').isVisible())) await page.getByTestId('pane-a-preview-btn').click();
  await expect(page.getByRole('checkbox', { name: 'Allow external document resources' })).not.toBeChecked({ timeout: 15000 });
  expect(receipts).not.toContain('/second-image');
});

test('Mermaid image nodes are checked before rendering can initiate a request', async ({ page }) => {
  await openPreview(page, 'image-node.md', `\`\`\`mermaid\nflowchart TD\n A@{ img: "${origin}/mermaid-image", label: "Controlled image", h: 32 }\n\`\`\``);
  const preview = page.getByTestId('markdown-preview');
  await expect(preview.locator('[data-mermaid-error]')).toHaveCount(1, { timeout: 20000 });
  expect(receipts).toEqual([]);
  await preview.getByRole('checkbox', { name: 'Allow external document resources' }).check();
  await expect.poll(() => receipts.includes('/mermaid-image')).toBe(true);
  await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(1, { timeout: 20000 });
  await expect(preview.locator('svg image')).toHaveAttribute('href', `${origin}/mermaid-image`);
});

interface RtcProbe {
  started: boolean;
  constructorAvailable: boolean;
  constructed: boolean;
  offerSet: boolean;
  gatheringState: string;
  candidates: number;
  errors: { name?: string; code?: number; text?: string }[];
}

function rtcProbeDocument(port: number): string {
  return `<h1>Static local fixture</h1><script>addEventListener('DOMContentLoaded',async()=>{
    const report={started:true,constructorAvailable:typeof RTCPeerConnection==='function',constructed:false,offerSet:false,gatheringState:'new',candidates:0,errors:[]};
    const save=()=>{document.body.dataset.rtcProbe=JSON.stringify(report)};save();
    if(!report.constructorAvailable)return;
    try{
      const pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}'}]});window.probePeer=pc;report.constructed=true;
      pc.onicecandidate=e=>{if(e.candidate)report.candidates++;save()};
      pc.onicegatheringstatechange=()=>{report.gatheringState=pc.iceGatheringState;save()};
      pc.onicecandidateerror=e=>{report.errors.push({code:e.errorCode,text:e.errorText});save()};
      pc.createDataChannel('local');const offer=await pc.createOffer();await pc.setLocalDescription(offer);report.offerSet=true;save();
    }catch(e){report.errors.push({name:e.name,text:e.message});save()}
  });</script>`;
}

async function readRtcProbe(frame: FrameLocator): Promise<RtcProbe | null> {
  const value = await frame.locator('body').getAttribute('data-rtc-probe');
  return value ? JSON.parse(value) as RtcProbe : null;
}

test('static default prevents WebRTC; trusted scripts and engine-specific loopback capability are measured separately', async ({ page }, testInfo) => {
  let packets = 0;
  let controlPackets = 0;
  const udp: Socket = createSocket('udp4');
  const controlUdp: Socket = createSocket('udp4');
  udp.on('message', () => packets++);
  controlUdp.on('message', () => controlPackets++);
  await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => controlUdp.bind(0, '127.0.0.1', resolve));
  try {
    const address = udp.address();
    await openPreview(page, 'stun.html', rtcProbeDocument(address.port));
    const frame = page.getByTestId('html-preview').locator('iframe').contentFrame();
    await expect(frame.getByText('Static local fixture')).toBeVisible();
    await expect(frame.locator('script')).toHaveCount(1);
    expect(await frame.locator('script').textContent()).toBe(HTML_SCROLL_BRIDGE);
    await expect(frame.locator('body')).not.toHaveAttribute('data-rtc-probe');
    // Deliberate egress observation window, not an application-lifecycle timing repair.
    await page.waitForTimeout(1500);
    expect(packets).toBe(0);
    expect(receipts).toEqual([]);
    // An independent opaque iframe distinguishes app script failures from native ICE policy.
    await page.evaluate((content) => {
      const control = document.createElement('iframe');
      control.id = 'native-rtc-control';
      control.sandbox = 'allow-scripts allow-modals';
      control.style.cssText = 'position:fixed;left:-10000px;width:200px;height:100px';
      control.srcdoc = content;
      document.body.append(control);
    }, rtcProbeDocument(controlUdp.address().port));
    const control = page.locator('#native-rtc-control').contentFrame();
    await expect.poll(async () => (await readRtcProbe(control))?.started).toBe(true);
    await expect.poll(async () => {
      const probe = await readRtcProbe(control);
      return controlPackets > 0 || probe?.gatheringState === 'complete' || probe?.constructorAvailable === false;
    }, { timeout: 10000 }).toBe(true);
    await page.getByRole('checkbox', { name: 'Trust this HTML: enable scripts and external resources' }).check();
    await expect.poll(async () => (await readRtcProbe(frame))?.started).toBe(true);
    const controlProbe = await readRtcProbe(control);
    if (controlProbe?.constructorAvailable) {
      await expect.poll(async () => (await readRtcProbe(frame))?.constructed).toBe(true);
      await expect.poll(async () => (await readRtcProbe(frame))?.offerSet).toBe(true);
    }
    if (controlPackets > 0) {
      await expect.poll(() => packets, { timeout: 10000 }).toBeGreaterThan(0);
    } else {
      await expect.poll(async () => {
        const probe = await readRtcProbe(frame);
        return packets > 0 || probe?.gatheringState === 'complete' || probe?.constructorAvailable === false;
      }, { timeout: 10000 }).toBe(true);
    }
    const probe = await readRtcProbe(frame);
    await testInfo.attach('trusted-script-capability', { body: Buffer.from(JSON.stringify({
      defaultPackets: 0, trustedPackets: packets, nativeControlPackets: controlPackets, probe, nativeControl: controlProbe,
      conclusion: packets > 0
        ? 'Explicit trusted scripts transmitted local STUN; authorized capability, not strict CSP isolation.'
        : 'Trusted script execution verified, but the native opaque-iframe control also emitted no local STUN. UDP egress measurement unavailable for this engine/profile; zero packets is NOT proof of WebRTC isolation.',
    }, null, 2)), contentType: 'application/json' });
  } finally {
    await page.evaluate(() => document.getElementById('native-rtc-control')?.remove()).catch(() => undefined);
    udp.close();
    controlUdp.close();
  }
});

test('Mermaid dark mode preserves internal gradients, renders non-black nodes and readable text', async ({ page }) => {
  // Toggle dark mode via RibbonToolbar theme dropdown
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 15000 });
  await page.getByLabel('Toggle theme').click();
  await page.getByRole('menuitem', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  // Open markdown document with Mermaid flowchart
  const diagramMarkdown = [
    '# Architecture Test',
    '```mermaid',
    'flowchart TD',
    '  Alpha[Alpha Safe Node] --> Beta[Beta Safe Node]',
    '```',
  ].join('\n');

  await page.getByTestId('hidden-file-input').setInputFiles({
    name: 'mermaid-dark.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(diagramMarkdown),
  });
  await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('mermaid-dark.md');
  await page.getByTestId('pane-a-preview-btn').click();

  const preview = page.getByTestId('markdown-preview');
  await expect(preview.getByTestId('mermaid-diagram')).toBeVisible({ timeout: 15000 });
  await expect(preview.locator('[data-mermaid-error]')).toHaveCount(0);

  // Verify that SVG <style> tag was preserved and not stripped
  const svgStyle = preview.locator('svg style');
  await expect(svgStyle).toHaveCount(1);
  expect(await svgStyle.textContent()).toContain('mermaid');

  // Verify node fill is not pitch black (#000000 / rgb(0, 0, 0))
  const nodeShape = preview.locator('svg .node rect, svg .node polygon, svg .node path').first();
  await expect(nodeShape).toBeVisible();
  const fill = await nodeShape.evaluate((el) => window.getComputedStyle(el).fill);
  expect(fill).not.toBe('rgb(0, 0, 0)');
  expect(fill).toBe('rgb(39, 39, 42)'); // Matches #27272a (mainBkg / CSS fallback)

  // Verify node text fill is legible light text (#f4f4f5 / rgb(244, 244, 245))
  const nodeText = preview.locator('svg .node text, svg .label text, svg text').first();
  await expect(nodeText).toBeVisible();
  const textFill = await nodeText.evaluate((el) => window.getComputedStyle(el).fill);
  expect(textFill).not.toBe('rgb(0, 0, 0)');
  expect(textFill).toBe('rgb(244, 244, 245)'); // Matches #f4f4f5 (nodeTextColor / CSS fallback)

  // Verify zero network egress (Axiom 1)
  expect(receipts).toEqual([]);
});

