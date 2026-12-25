import { useEffect, useId, useState } from 'react';
import { Download, FileCode, FileText, Printer } from 'lucide-react';
import { cn } from '../lib/utils';
import { monaco } from '../lib/monaco-setup';
import { buildExportDocument, captureMarkdownExportSnapshot, exportHtmlFilename, exportKind } from '../lib/export';
import type { ExportSource } from '../lib/export';
import { downloadPdf } from '../lib/pdf';
import { getCompletedMarkdownPreviewSnapshot } from '../lib/preview-policy';
import type { MarkdownPreviewSnapshot } from '../lib/preview-policy';
import { MarkdownPreview } from './MarkdownPreview';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';

export interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** File identity plus restore generation; resets resource consent on switches. */
  documentKey: string;
  source: ExportSource;
  /** Resolved application theme. Defaults to the current document theme class. */
  theme?: 'light' | 'dark';
}

export function ExportDialog(props: ExportDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <ExportSession key={props.documentKey} {...props} />}
    </Dialog>
  );
}

function ExportSession({ source, theme = typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light', onOpenChange }: ExportDialogProps) {
  const checkboxId = useId();
  const [allowExternalResources, setAllowExternalResources] = useState(false);
  const [error, setError] = useState('');
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [completed, setCompleted] = useState<MarkdownPreviewSnapshot>();
  const kind = exportKind(source);

  useEffect(() => {
    if (kind !== 'markdown' || !container) return;
    let frame = 0;
    let active = true;
    const check = () => {
      if (!active) return;
      const snapshot = getCompletedMarkdownPreviewSnapshot(container, { content: source.content, theme, allowExternalResources: false });
      if (snapshot) setCompleted(snapshot);
      else frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [kind, container, source.content, theme]);

  const current = kind === 'markdown' && container
    ? getCompletedMarkdownPreviewSnapshot(container, { content: source.content, theme, allowExternalResources: false, generation: completed?.generation })
    : undefined;
  const ready = kind !== 'markdown' || (current !== undefined && current === completed);

  function generate(): string {
    let codeTokens;
    if (kind === 'code') {
      try { codeTokens = monaco.editor.tokenize(source.content, source.language); }
      catch { /* Unavailable tokenizer: retain readable escaped source. */ }
    }
    let snapshot;
    if (kind === 'markdown') {
      const latest = container && getCompletedMarkdownPreviewSnapshot(container, { content: source.content, theme, allowExternalResources: false, generation: completed?.generation });
      if (!latest || latest !== completed || container?.querySelector('.markdown-body')?.innerHTML !== latest.html) {
        throw new Error('Markdown rendering is not complete for this document. Please wait for the current diagrams and highlighting.');
      }
      snapshot = { ...captureMarkdownExportSnapshot(source.content, container!), errors: latest.errors };
    }
    return buildExportDocument(source, { allowExternalResources, codeTokens, renderedMarkdown: snapshot });
  }

  function download() {
    setError('');
    try {
      const url = URL.createObjectURL(new Blob([generate()], { type: 'text/html;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = exportHtmlFilename(source.name);
      document.body.append(link);
      link.click();
      link.remove();
      // Give the browser time to consume the download URL before revocation.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'HTML export failed.'); }
  }

  async function handleDirectPdf() {
    setError('');
    try {
      await downloadPdf(source, { previewContainer: container });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'PDF export failed.');
    }
  }

  function print() {
    setError('');
    let popup: Window | null = null;
    let url: string | null = null;
    try {
      const html = generate();
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      url = URL.createObjectURL(blob);
      popup = window.open(url, '_blank');
      if (!popup) throw new Error('The print window was blocked. Allow popups, or download HTML and print it in your browser.');
      const printWindow = popup;
      const revokeUrl = url;
      let triggered = false;
      const triggerPrint = () => {
        if (triggered) return;
        triggered = true;
        try {
          printWindow.focus();
          printWindow.print();
        } catch {
          setError('Automatic printing was unavailable. Use the print window’s browser menu to Print / Save as PDF.');
        } finally {
          setTimeout(() => URL.revokeObjectURL(revokeUrl), 60000);
        }
      };
      try {
        printWindow.addEventListener('load', triggerPrint, { once: true });
      } catch { /* ignore */ }
      const timer = setInterval(() => {
        try {
          if (printWindow.location.href !== 'about:blank' && printWindow.document && printWindow.document.readyState === 'complete') {
            clearInterval(timer);
            triggerPrint();
          }
        } catch {
          clearInterval(timer);
        }
      }, 20);
      setTimeout(() => {
        clearInterval(timer);
        triggerPrint();
      }, 3000);
    } catch (cause) {
      if (url) URL.revokeObjectURL(url);
      popup?.close();
      setError(cause instanceof Error ? cause.message : 'Could not open the print window.');
    }
  }

  return (
    <DialogContent className="sm:max-w-xl md:max-w-2xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Download className="w-5 h-5 text-primary" aria-hidden="true" />
          <span>Export / Print</span>
        </DialogTitle>
        <DialogDescription>
          Export {source.name} to a standalone file or open the system print view.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3 py-1">
        {/* Card 1: Direct PDF Document */}
        <div className="rounded-lg border bg-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-accent/30 transition-colors">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2 rounded-md bg-red-500/10 text-red-500 shrink-0">
              <FileText className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 font-medium text-sm">
                <span>PDF Document</span>
                <span className="text-[0.625rem] font-mono uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground border">.pdf</span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Direct client-side binary generation with syntax formatting and dynamic pagination. Fast, headless, and offline.
              </p>
            </div>
          </div>
          <Button
            data-testid="export-direct-pdf-btn"
            onClick={handleDirectPdf}
            disabled={!ready}
            size="sm"
            className="shrink-0 gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download PDF
          </Button>
        </div>

        {/* Card 2: Standalone HTML Document */}
        <div className="rounded-lg border bg-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-accent/30 transition-colors">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2 rounded-md bg-blue-500/10 text-blue-500 shrink-0">
              <FileCode className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 font-medium text-sm">
                <span>HTML Document</span>
                <span className="text-[0.625rem] font-mono uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground border">.html</span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Self-contained HTML file with syntax-highlighted tokens and offline vector diagrams.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            onClick={download}
            disabled={!ready}
            size="sm"
            className="shrink-0 gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download HTML
          </Button>
        </div>

        {/* Card 3: Browser Print / Native PDF */}
        <div className="rounded-lg border bg-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-accent/30 transition-colors">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2 rounded-md bg-emerald-500/10 text-emerald-500 shrink-0">
              <Printer className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 font-medium text-sm">
                <span>Browser Print & System PDF</span>
                <span className="text-[0.625rem] font-mono uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground border">System</span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Opens your browser's native print preview dialog to print to hardware or save via OS print driver.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            onClick={print}
            disabled={!ready}
            size="sm"
            className="shrink-0 gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            Print / Save as PDF
          </Button>
        </div>
      </div>

      {kind !== 'code' && (
        <div className="rounded-lg border bg-muted/30 p-3">
          <label htmlFor={checkboxId} className="flex items-start gap-3 cursor-pointer text-xs select-none">
            <input
              id={checkboxId}
              type="checkbox"
              checked={allowExternalResources}
              onChange={(event) => setAllowExternalResources(event.target.checked)}
              className="mt-0.5 rounded border-muted-foreground/30 text-primary focus:ring-primary h-4 w-4 shrink-0"
            />
            <div>
              <span className="font-medium text-foreground">Allow external document images and links</span>
              <p className="text-muted-foreground text-[0.6875rem] mt-0.5">
                External images and links will not be blocked. Scripts, fonts, and active connections remain strictly sandboxed.
              </p>
            </div>
          </label>
        </div>
      )}

      {kind === 'html' && (
        <p className="text-xs text-muted-foreground">
          HTML scripts and original styles are removed; readable document structure uses the export stylesheet.
        </p>
      )}

      {kind === 'markdown' && (
        <>
          <p role="status" className="text-xs text-muted-foreground flex items-center gap-2">
            <span className={cn("w-2 h-2 rounded-full shrink-0", ready ? "bg-emerald-500" : "bg-amber-500 animate-pulse")} />
            <span>{ready ? 'Local diagrams and code highlighting are ready for export.' : 'Preparing local diagrams and code highlighting…'}</span>
          </p>
          {current?.errors.length ? (
            <div role="alert" className="text-xs rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-destructive space-y-1">
              <p className="font-medium">Some rendering failed; the export includes these warnings and readable source where rendering failed.</p>
              <ul className="list-disc list-inside space-y-0.5 opacity-90">
                {current.errors.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {/* Real layout is necessary for Mermaid; visibility:hidden is not display:none.
              Internal preview consent stays denied. Export consent rebuilds source URLs. */}
          <div aria-hidden="true" inert style={{ position: 'fixed', left: '-625rem', top: 0, width: '60rem', height: '50rem', visibility: 'hidden', pointerEvents: 'none' }}>
            <MarkdownPreview key={`${theme}:${source.content}`} content={source.content} theme={theme} onMountContainer={setContainer} />
          </div>
        </>
      )}

      {error && (
        <div role="alert" className="text-xs rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
          {error}
        </div>
      )}

      <DialogFooter className="sm:justify-between items-center gap-2 pt-2 border-t">
        <span className="text-[0.6875rem] text-muted-foreground hidden sm:inline">
          Exports are processed client-side; the source buffer is never modified.
        </span>
        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
