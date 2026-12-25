import * as React from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from './skeleton';

export { Skeleton };

/**
 * WorkspaceTreeSkeleton:
 * A left-sidebar skeleton matching the exact dimensions of WorkspaceTree (w-64 lg:w-72),
 * with an animated header shimmer (folder icon + title placeholder + action button),
 * search bar placeholder, and 6-8 nested tree file/folder row shimmers.
 */
export function WorkspaceTreeSkeleton({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      role="status"
      aria-label="Loading workspace..."
      data-testid="workspace-tree-skeleton"
      className={cn(
        'w-64 lg:w-72 flex-1 h-full p-3 space-y-3 overflow-hidden text-sm select-none',
        className
      )}
      {...props}
    >
      {/* Header shimmer: folder icon + title placeholder + action button */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1">
          <Skeleton className="size-4 shrink-0 rounded" />
          <Skeleton className="h-4 w-32 rounded" />
        </div>
        <Skeleton className="h-6 w-12 rounded" />
      </div>

      {/* Helper text shimmer */}
      <Skeleton className="h-3 w-4/5 rounded" />

      {/* Action / Search bar placeholder */}
      <div className="flex gap-2">
        <Skeleton className="h-8 flex-1 rounded" />
        <Skeleton className="h-8 w-16 rounded" />
      </div>

      {/* 6-8 nested tree file/folder row shimmers */}
      <div className="space-y-2 pt-1">
        {/* Row 1: Root folder */}
        <div className="flex items-center gap-2 pl-1">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-24 rounded" />
        </div>
        {/* Row 2: Nested file */}
        <div className="flex items-center gap-2 pl-5">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-32 rounded" />
        </div>
        {/* Row 3: Nested file */}
        <div className="flex items-center gap-2 pl-5">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-28 rounded" />
        </div>
        {/* Row 4: Sub folder */}
        <div className="flex items-center gap-2 pl-5">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-20 rounded" />
        </div>
        {/* Row 5: Deeply nested file */}
        <div className="flex items-center gap-2 pl-9">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-36 rounded" />
        </div>
        {/* Row 6: Deeply nested file */}
        <div className="flex items-center gap-2 pl-9">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-24 rounded" />
        </div>
        {/* Row 7: Sibling folder */}
        <div className="flex items-center gap-2 pl-1">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-28 rounded" />
        </div>
        {/* Row 8: Sibling nested file */}
        <div className="flex items-center gap-2 pl-5">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-30 rounded" />
        </div>
      </div>
    </div>
  );
}

/**
 * OutlinePanelSkeleton:
 * A right-sidebar skeleton matching the exact dimensions of OutlinePanel (w-64 lg:w-72),
 * with header shimmer, badge pill shimmer, and 8-10 symbol outline row shimmers
 * (icon + function/class name placeholders).
 */
export function OutlinePanelSkeleton({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      role="status"
      aria-label="Loading outline..."
      data-testid="outline-panel-skeleton"
      className={cn(
        'w-64 lg:w-72 flex-1 h-full p-3 space-y-3 overflow-hidden text-sm bg-background text-foreground select-none',
        className
      )}
      {...props}
    >
      {/* Header shimmer + badge pill shimmer */}
      <div className="flex items-center justify-between">
        <Skeleton className="h-5 w-20 rounded" />
        <Skeleton className="h-4 w-16 rounded-full" />
      </div>
      <Skeleton className="h-3 w-28 rounded mb-2" />

      {/* 8-10 symbol outline row shimmers */}
      <div className="space-y-2 pt-1">
        {/* Row 1: Class symbol */}
        <div className="flex items-center gap-2">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-32 rounded" />
          <Skeleton className="h-3 w-10 ml-auto rounded" />
        </div>
        {/* Row 2: Method symbol (nested) */}
        <div className="flex items-center gap-2 pl-4">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-28 rounded" />
          <Skeleton className="h-3 w-8 ml-auto rounded" />
        </div>
        {/* Row 3: Method symbol (nested) */}
        <div className="flex items-center gap-2 pl-4">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-36 rounded" />
          <Skeleton className="h-3 w-8 ml-auto rounded" />
        </div>
        {/* Row 4: Property symbol (nested) */}
        <div className="flex items-center gap-2 pl-4">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-24 rounded" />
          <Skeleton className="h-3 w-8 ml-auto rounded" />
        </div>
        {/* Row 5: Interface symbol */}
        <div className="flex items-center gap-2">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-28 rounded" />
          <Skeleton className="h-3 w-12 ml-auto rounded" />
        </div>
        {/* Row 6: Property symbol (nested) */}
        <div className="flex items-center gap-2 pl-4">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-20 rounded" />
          <Skeleton className="h-3 w-8 ml-auto rounded" />
        </div>
        {/* Row 7: Standalone function symbol */}
        <div className="flex items-center gap-2">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-36 rounded" />
          <Skeleton className="h-3 w-10 ml-auto rounded" />
        </div>
        {/* Row 8: Standalone function symbol */}
        <div className="flex items-center gap-2">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3.5 w-30 rounded" />
          <Skeleton className="h-3 w-10 ml-auto rounded" />
        </div>
        {/* Row 9: Type / constant symbol */}
        <div className="flex items-center gap-2">
          <Skeleton className="size-3.5 shrink-0 rounded" />
          <Skeleton className="h-3 w-24 rounded" />
          <Skeleton className="h-3 w-8 ml-auto rounded" />
        </div>
      </div>
    </div>
  );
}

/**
 * DialogSkeleton:
 * A clean dialog content skeleton with header title shimmer, description shimmer,
 * card placeholders, and footer action shimmers.
 */
export function DialogSkeleton({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Loading..."
      data-testid="dialog-skeleton"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        className={cn(
          'bg-background text-foreground w-full max-w-lg rounded-lg border border-border p-6 shadow-lg space-y-4 animate-in fade-in-0 zoom-in-95 select-none',
          className
        )}
        {...props}
      >
        {/* Header title & description shimmer */}
        <div className="space-y-2">
          <Skeleton className="h-6 w-2/5 rounded" />
          <Skeleton className="h-4 w-4/5 rounded" />
        </div>

        {/* Card placeholders */}
        <div className="space-y-3 py-2">
          <Skeleton className="h-24 w-full rounded-md" />
          <Skeleton className="h-16 w-full rounded-md" />
        </div>

        {/* Footer action shimmers */}
        <div className="flex justify-end gap-2 pt-2">
          <Skeleton className="h-9 w-20 rounded-md" />
          <Skeleton className="h-9 w-28 rounded-md" />
        </div>
      </div>
    </div>
  );
}

/**
 * EditorSkeleton:
 * Pure geometric wireframe skeleton for the code editor area during initial
 * workspace hydration, with zero visible text, line numbers gutter, and
 * indented code line placeholders.
 */
export function EditorSkeleton({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      role="status"
      aria-label="Loading workspace..."
      data-testid="editor-skeleton"
      className={cn(
        'h-full w-full flex bg-background text-foreground select-none overflow-hidden animate-pulse',
        className
      )}
      {...props}
    >
      <span className="sr-only">Loading workspace…</span>

      {/* Line numbers gutter */}
      <div className="w-[2.875rem] pt-2.5 pb-2 pr-2.5 flex flex-col items-end gap-[0.6875rem] border-r border-border/40 shrink-0">
        <Skeleton className="h-2 w-3.5 rounded" />
        <Skeleton className="h-2 w-3.5 rounded" />
        <Skeleton className="h-2 w-3.5 rounded" />
        <Skeleton className="h-2 w-4 rounded" />
        <Skeleton className="h-2 w-4 rounded" />
        <Skeleton className="h-2 w-4 rounded" />
        <Skeleton className="h-2 w-4.5 rounded" />
        <Skeleton className="h-2 w-4.5 rounded" />
        <Skeleton className="h-2 w-4.5 rounded" />
        <Skeleton className="h-2 w-4.5 rounded" />
        <Skeleton className="h-2 w-4.5 rounded" />
        <Skeleton className="h-2 w-4.5 rounded" />
      </div>

      {/* Code body lines */}
      <div className="flex-1 pt-2.5 pb-2 px-4 flex flex-col gap-[0.6875rem]">
        <Skeleton className="h-2 w-[8rem] rounded" />
        <Skeleton className="h-2 w-[12rem] ml-4 rounded" />
        <Skeleton className="h-2 w-[15rem] ml-8 rounded" />
        <Skeleton className="h-2 w-[7rem] ml-8 rounded" />
        <Skeleton className="h-2 w-[4.5rem] ml-4 rounded" />
        <div className="h-2" />
        <Skeleton className="h-2 w-[18rem] rounded" />
        <Skeleton className="h-2 w-[13rem] ml-4 rounded" />
        <Skeleton className="h-2 w-[10.5rem] ml-4 rounded" />
        <Skeleton className="h-2 w-[9rem] ml-4 rounded" />
        <Skeleton className="h-2 w-[3.5rem] rounded" />
        <div className="h-2" />
        <Skeleton className="h-2 w-[11.25rem] rounded" />
        <Skeleton className="h-2 w-[14.5rem] ml-4 rounded" />
        <Skeleton className="h-2 w-[6rem] rounded" />
        <Skeleton className="h-2 w-[9.5rem] rounded" />
      </div>
    </div>
  );
}

/**
 * WhiteboardSkeleton:
 * An offline wireframe loading skeleton matching the dimensions of the Excalidraw whiteboard canvas,
 * featuring a shimmering top toolbar with tool placeholders, zoom controls, a central diagram card,
 * and accessibility indicators.
 * Strictly complies with the Zero `px` Hard Rule: relative units (rem, em, vh, vw, %) only.
 */
export function WhiteboardSkeleton({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      role="status"
      aria-label="Loading whiteboard..."
      data-testid="whiteboard-skeleton"
      className={cn(
        'h-full w-full flex flex-col bg-background/50 p-4 gap-4 select-none relative overflow-hidden',
        className
      )}
      {...props}
    >
      <span className="sr-only">Loading Excalidraw whiteboard…</span>

      {/* Top toolbar with tool placeholders and controls */}
      <div className="flex items-center justify-between border-b pb-3 border-border/40 shrink-0">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-16 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-8 rounded-md" />
        </div>
      </div>

      {/* Central diagram card wireframe placeholder */}
      <div className="flex-1 w-full flex items-center justify-center p-8">
        <div className="w-full max-w-xl flex flex-col items-center gap-4">
          <Skeleton className="h-48 w-full rounded-xl" />
          <div className="flex gap-4 w-full justify-center">
            <Skeleton className="h-4 w-1/3 rounded" />
            <Skeleton className="h-4 w-1/4 rounded" />
          </div>
        </div>
      </div>

      {/* Bottom status and zoom actions */}
      <div className="flex items-center justify-between pt-2 border-t border-border/30 shrink-0">
        <Skeleton className="h-6 w-24 rounded" />
        <Skeleton className="h-6 w-32 rounded" />
      </div>
    </div>
  );
}

/**
 * MarkdownPreviewSkeleton:
 * An accessible loading skeleton for the live MarkdownPreview pane,
 * rendering shimmers for heading, paragraphs, and code block.
 */
export function MarkdownPreviewSkeleton({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  return (
    <div
      role="status"
      aria-label="Loading preview..."
      data-testid="markdown-preview-skeleton"
      className={cn(
        'h-full w-full p-6 space-y-4 bg-background text-foreground select-none overflow-hidden animate-pulse',
        className
      )}
      {...props}
    >
      <span className="sr-only">Loading preview…</span>
      <Skeleton className="h-7 w-2/5 rounded" />
      <div className="space-y-2 pt-2">
        <Skeleton className="h-4 w-11/12 rounded" />
        <Skeleton className="h-4 w-4/5 rounded" />
        <Skeleton className="h-4 w-3/4 rounded" />
      </div>
      <div className="pt-4 space-y-2">
        <Skeleton className="h-5 w-1/3 rounded" />
        <Skeleton className="h-4 w-5/6 rounded" />
        <Skeleton className="h-4 w-2/3 rounded" />
      </div>
      <div className="pt-4">
        <Skeleton className="h-28 w-full rounded-md" />
      </div>
    </div>
  );
}
