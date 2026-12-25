/**
 * Oh My NotepadXX — Word-Style Ribbon Toolbar (Sprint 5 - F22)
 *
 * Provides a two-tier command ribbon:
 * 1. Top Tab Strip: Home, Edit, View, Macro & Scripts, Tools & Settings, Help + Quick Access Utilities.
 * 2. Active Ribbon Body: Grouped domain sections with vertical borders and uppercase labels.
 */

import React from 'react';
import {
  Plus,
  Sparkles,
  ChevronDown,
  FilePlus,
  FolderOpen,
  Save,
  X,
  Search,
  Replace,
  GitCompare,
  Columns2,
  Rows2,
  WrapText,
  ListTree,
  Download,
  Upload,
  Maximize2,
  Terminal,
  HelpCircle,
  Info,
  Sun,
  Moon,
  BookOpen,
  Cpu,
  Layers,
  Settings2,
  CheckCircle,
  PenTool,
  RefreshCw,
  Plug,
} from 'lucide-react';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import type { TemplateGroup } from '../templates';
import { TellMeSearch } from './TellMeSearch';
import type { ParsedCommand } from '../lib/commands';
import { ALL_LANGUAGES } from '../lib/languages';
import { MacroToolbar, type MacroToolbarProps } from './MacroToolbar';
import { MCP_SETUP_ENABLED } from '../lib/constants';

export type RibbonTabId = 'home' | 'edit' | 'view' | 'macro' | 'tools' | 'help';

export interface RibbonToolbarProps {
  activeTabId: RibbonTabId;
  onTabChange: (tab: RibbonTabId) => void;

  // File operations
  onAddTab: () => void;
  onAddTemplate: (tmpl: { name: string; language: string; content: string }) => void;
  onOpenNewFileDialog: () => void;
  onOpenFile: () => void;
  onSaveFile: () => void;
  onSaveAsFile?: () => void;
  onCloseTab: () => void;
  finishMenuAction: (e: Event) => void;
  pendingMenuActionRef: React.MutableRefObject<(() => void) | null>;

  // Search & Edit operations
  showSearchDrawer: boolean;
  onToggleSearchDrawer: () => void;
  onFind: () => void;
  onReplace: () => void;
  onFormatDocument?: () => void;
  showDiffDialog: boolean;
  onOpenDiffDialog: () => void;

  // Layout & View operations
  splitActive: boolean;
  splitDirection: 'horizontal' | 'vertical';
  onSplit: (direction: 'horizontal' | 'vertical') => void;
  wordWrap: boolean;
  onToggleWrap: () => void;
  showWorkspaceSidebar: boolean;
  onToggleWorkspaceSidebar: () => void;
  showOutlinePanel: boolean;
  onToggleOutlinePanel: () => void;
  showExportDialog: boolean;
  onOpenExportDialog: () => void;
  onEnterZenMode: () => void;

  // Tools & Preferences
  currentLanguage: string;
  onLanguageChange: (lang: string) => void;
  currentFontSize: number;
  onFontSizeChange: (size: number) => void;
  onCreateBackup: () => void;
  onRestoreClick: () => void;
  onNewWhiteboard?: () => void;
  theme?: 'light' | 'dark' | 'system';
  onThemeChange: (theme: 'light' | 'dark' | 'system') => void;

  // Automation & Macro props
  macroToolbarProps: MacroToolbarProps;

  // Utilities & Help
  onOpenCommandBar: () => void;
  /** Tell Me omnibox wiring (all optional so the ribbon renders standalone). */
  onExecuteCommand?: (cmd: ParsedCommand) => void;
  openTabs?: Array<{ id: number; name: string }>;
  onFocusTab?: (tabId: number) => void;
  tellMeInputRef?: React.RefObject<HTMLInputElement | null>;
  onOpenHelp: (topic?: string) => void;
  onOpenAbout: () => void;
  onOpenWelcome: () => void;
  onOpenPatchNotes?: () => void;
  onOpenMcpSetup?: () => void;
  mcpConnectionState?: 'disconnected' | 'connecting' | 'connected';
  showMcpDrawer?: boolean;
  onToggleMcpDrawer?: () => void;

  // Application & PWA Installation
  isAppInstalled?: boolean;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
  onOpenOfflineModal?: () => void;

  // Application & PWA Updates
  onCheckForUpdate?: () => void;
  isCheckingUpdate?: boolean;
}

interface RibbonGroupProps {
  label: string;
  children: React.ReactNode;
}

function RibbonGroup({ label, children }: RibbonGroupProps) {
  return (
    <div className="flex flex-col justify-between border-r border-border/50 last:border-r-0 pr-2 last:pr-0 shrink-0 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0 max-w-full">
        {children}
      </div>
      <span className="text-[0.5625rem] font-bold text-muted-foreground/60 uppercase tracking-widest text-center select-none pt-0.5">
        {label}
      </span>
    </div>
  );
}

export function RibbonToolbar({
  activeTabId,
  onTabChange,
  onAddTab,
  onAddTemplate,
  onOpenNewFileDialog,
  onOpenFile,
  onSaveFile,
  onSaveAsFile,
  onCloseTab,
  finishMenuAction,
  pendingMenuActionRef,
  showSearchDrawer,
  onToggleSearchDrawer,
  onFind,
  onReplace,
  onFormatDocument,
  showDiffDialog,
  onOpenDiffDialog,
  splitActive,
  splitDirection,
  onSplit,
  wordWrap,
  onToggleWrap,
  showWorkspaceSidebar,
  onToggleWorkspaceSidebar,
  showOutlinePanel,
  onToggleOutlinePanel,
  showExportDialog,
  onOpenExportDialog,
  onEnterZenMode,
  currentLanguage,
  onLanguageChange,
  currentFontSize,
  onFontSizeChange,
  onCreateBackup,
  onRestoreClick,
  onNewWhiteboard,
  onThemeChange,
  macroToolbarProps,
  onOpenCommandBar,
  onExecuteCommand,
  openTabs,
  onFocusTab,
  tellMeInputRef,
  onOpenHelp,
  onOpenAbout,
  onOpenWelcome,
  onOpenPatchNotes,
  onOpenMcpSetup,
  mcpConnectionState = 'disconnected',
  showMcpDrawer = false,
  onToggleMcpDrawer,
  isAppInstalled = false,
  canInstallApp = false,
  onInstallApp,
  onOpenOfflineModal,
  onCheckForUpdate,
  isCheckingUpdate = false,
}: RibbonToolbarProps) {
  const [templateSearch, setTemplateSearch] = React.useState('');
  const [templatesModule, setTemplatesModule] = React.useState<{
    groupTemplatesByCategory: (query?: string) => TemplateGroup[];
  } | null>(null);
  const ensureTemplatesLoaded = React.useCallback(() => {
    if (templatesModule) return;
    void import('../templates').then((mod) => {
      setTemplatesModule({ groupTemplatesByCategory: mod.groupTemplatesByCategory });
    });
  }, [templatesModule]);
  const templateGroups = React.useMemo<TemplateGroup[]>(
    () => (templatesModule ? templatesModule.groupTemplatesByCategory(templateSearch) : []),
    [templatesModule, templateSearch]
  );
  const ribbonBodyRef = React.useRef<HTMLDivElement>(null);
  const reselectHandledRef = React.useRef(false);
  const [canScrollLeft, setCanScrollLeft] = React.useState(false);
  const [canScrollRight, setCanScrollRight] = React.useState(false);

  const checkScroll = React.useCallback(() => {
    const el = ribbonBodyRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 2);
    setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 2);
  }, []);

  React.useEffect(() => {
    checkScroll();
    const el = ribbonBodyRef.current;
    if (!el) return;

    el.addEventListener('scroll', checkScroll, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => checkScroll());
      observer.observe(el);
    }
    const onResize = () => checkScroll();
    window.addEventListener('resize', onResize);

    return () => {
      el.removeEventListener('scroll', checkScroll);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [checkScroll, activeTabId]);

  const tabs: Array<{ id: RibbonTabId; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Layers size={12} className="mr-1 opacity-70" /> },
    { id: 'edit', label: 'Edit', icon: <Search size={12} className="mr-1 opacity-70" /> },
    { id: 'view', label: 'View', icon: <Columns2 size={12} className="mr-1 opacity-70" /> },
    { id: 'macro', label: 'Macro & Scripts', icon: <Cpu size={12} className="mr-1 opacity-70" /> },
    { id: 'tools', label: 'Tools & Settings', icon: <Settings2 size={12} className="mr-1 opacity-70" /> },
    { id: 'help', label: 'Help', icon: <BookOpen size={12} className="mr-1 opacity-70" /> },
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    let targetIndex = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      targetIndex = (index + 1) % tabs.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      targetIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (e.key === 'Home') {
      e.preventDefault();
      targetIndex = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      targetIndex = tabs.length - 1;
    }

    if (targetIndex >= 0) {
      const targetTab = tabs[targetIndex];
      onTabChange(targetTab.id);
      const targetEl = document.querySelector<HTMLButtonElement>(`[data-testid="ribbon-tab-${targetTab.id}"]`);
      targetEl?.focus();
      if (typeof targetEl?.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    }
  };

  return (
    <div
      className="flex flex-col shrink-0 select-none"
      role="toolbar"
      aria-label="Editor Ribbon Toolbar"
    >
      {/* 1. Top Tab Strip */}
      <div className="min-h-9 bg-muted/60 border-b flex flex-wrap items-center justify-between px-2 py-1 text-xs select-none gap-x-2 gap-y-1">
        {/* Tab Buttons */}
        <div
          role="tablist"
          aria-label="Ribbon Tabs"
          className="w-full sm:w-auto flex flex-wrap items-center gap-1 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden scroll-smooth touch-pan-x min-w-0 shrink-0 py-0.5"
        >
          {tabs.map((tab, index) => {
            const isActive = activeTabId === tab.id;
            return (
              <button
                key={tab.id}
                id={`ribbon-tab-${tab.id}`}
                role="tab"
                aria-selected={isActive}
                aria-controls={`ribbon-panel-${tab.id}`}
                tabIndex={isActive ? 0 : -1}
                type="button"
                data-testid={`ribbon-tab-${tab.id}`}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`flex items-center px-3 py-1 text-xs transition-colors rounded-t-md cursor-pointer whitespace-nowrap focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring ${
                  isActive
                    ? 'font-semibold bg-background text-foreground border-b-2 border-primary shadow-xs'
                    : 'font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Office-Style Global "Tell Me" Omnibox (inline, type-in-place) */}
        <div className="basis-full sm:basis-72 flex-1 min-w-0 sm:min-w-72 max-w-none xl:max-w-md xl:mx-2 flex items-center justify-center">
          <TellMeSearch
            tabs={openTabs}
            fontSize={currentFontSize}
            onExecuteCommand={onExecuteCommand}
            onFocusTab={onFocusTab}
            onFontSizeChange={onFontSizeChange}
            onThemeChange={onThemeChange}
            inputRef={tellMeInputRef}
          />
        </div>

        {/* Quick-Access Utilities (Right-aligned, persistent across all tabs) */}
        <div className="flex items-center gap-1 xl:gap-2 shrink-0 ml-auto">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 has-[>svg]:px-0 md:w-auto md:px-2.5 md:has-[>svg]:px-2.5 text-xs shrink-0 whitespace-nowrap"
            onClick={onOpenCommandBar}
            title="Command bar (F1 or Ctrl+Shift+P)"
            aria-label="Command bar"
            data-testid="command-bar-btn"
          >
            <Terminal size={13} className="md:mr-1" />
            <span className="hidden md:inline">Commands</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 has-[>svg]:px-0 sm:w-auto sm:px-2.5 sm:has-[>svg]:px-2.5 text-xs shrink-0 whitespace-nowrap"
            onClick={onEnterZenMode}
            title="Zen Mode (Ctrl+K Z)"
            aria-label="Zen Mode"
            data-testid="zen-mode-btn"
          >
            <Maximize2 size={13} className="sm:mr-1" />
            <span className="hidden sm:inline">Zen</span>
          </Button>

          {/* Theme Mode Toggle */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-7 w-7 p-0 shrink-0"
                aria-label="Toggle theme"
              >
                <Sun className="h-3.5 w-3.5 scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
                <Moon className="absolute h-3.5 w-3.5 scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
                <span className="sr-only">Toggle theme</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onThemeChange('light')}>Light</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onThemeChange('dark')}>Dark</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onThemeChange('system')}>System</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Data & Backup Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-7 w-7 p-0 shrink-0"
                title="Data & Backup"
                aria-label="Data & Backup"
              >
                <Download size={13} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onCreateBackup}>
                <Download className="h-4 w-4 mr-2" />
                Backup to File
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onRestoreClick}>
                <Upload className="h-4 w-4 mr-2" />
                Restore from File
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 has-[>svg]:px-0 sm:w-auto sm:px-2.5 sm:has-[>svg]:px-2.5 text-xs shrink-0 whitespace-nowrap"
            onClick={() => onOpenHelp('overview')}
            title="Manual & Help (/help)"
            aria-label="Manual & Help"
            data-testid="help-btn"
          >
            <HelpCircle size={13} className="sm:mr-1" />
            <span className="hidden sm:inline text-xs font-medium">Help / Man</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7 p-0 shrink-0"
            onClick={onOpenAbout}
            title="About Oh My NotepadXX"
            aria-label="About Oh My NotepadXX"
            data-testid="about-btn"
          >
            <Info size={13} />
          </Button>
        </div>
      </div>

      {/* 2. Active Ribbon Body */}
      <div className="relative border-b bg-background/95">
        {/* Left scroll fade indicator */}
        <div
          data-testid="ribbon-scroll-fade-left"
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-background via-background/80 to-transparent z-10 transition-opacity duration-200 ${
            canScrollLeft ? 'opacity-100' : 'opacity-0'
          }`}
        />

        <div
          ref={ribbonBodyRef}
          onScroll={checkScroll}
          id={`ribbon-panel-${activeTabId}`}
          role="tabpanel"
          aria-labelledby={`ribbon-tab-${activeTabId}`}
          className="min-h-16 px-2 py-1 flex flex-wrap items-stretch content-start overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden scroll-smooth touch-pan-x overscroll-x-contain shrink-0 gap-x-2 gap-y-1.5"
          data-testid="ribbon-body-scroll-container"
        >
        {activeTabId === 'home' && (
          <>
            {/* FILE Group */}
            <RibbonGroup label="File">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 text-xs"
                    data-testid="new-menu-btn"
                    title="Create new file or tab (Alt+N)"
                  >
                    <Plus size={14} className="sm:mr-1" />
                    <span className="hidden sm:inline">New</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" onCloseAutoFocus={finishMenuAction}>
                  <DropdownMenuItem
                    onSelect={() => {
                      pendingMenuActionRef.current = onAddTab;
                    }}
                    data-testid="new-tab-item"
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    New Tab (Alt+N)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      pendingMenuActionRef.current = onOpenNewFileDialog;
                    }}
                    data-testid="new-file-dialog-item"
                  >
                    <FilePlus className="h-4 w-4 mr-2" />
                    New File... (Alt+Shift+N)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      pendingMenuActionRef.current = onOpenNewFileDialog;
                    }}
                    data-testid="new-template-item"
                  >
                    <Sparkles className="h-4 w-4 mr-2 text-primary" />
                    From Template...
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Dedicated Templates Toolbar Dropdown */}
              <DropdownMenu
                onOpenChange={(open) => {
                  if (open) {
                    ensureTemplatesLoaded();
                  } else {
                    setTemplateSearch('');
                  }
                }}
              >
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 text-xs"
                    data-testid="templates-menu-btn"
                    title="Create new file from starter template"
                    onPointerEnter={ensureTemplatesLoaded}
                    onFocus={ensureTemplatesLoaded}
                  >
                    <Sparkles size={14} className="sm:mr-1 text-primary" />
                    <span className="font-medium hidden sm:inline">Templates</span>
                    <ChevronDown size={12} className="ml-1 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-72 max-h-[36rem] overflow-y-auto p-0"
                  onCloseAutoFocus={finishMenuAction}
                >
                  <div className="p-2 border-b sticky top-0 bg-popover z-10">
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted/50 border border-input focus-within:ring-1 focus-within:ring-ring">
                      <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <input
                        type="text"
                        placeholder="Search templates (e.g. python, sql, adr)..."
                        aria-label="Search templates"
                        value={templateSearch}
                        onChange={(e) => setTemplateSearch(e.target.value)}
                        onKeyDown={(e) => {
                          // Prevent Radix typeahead/arrow navigation from trapping typing
                          if (e.key !== 'Escape') e.stopPropagation();
                        }}
                        className="w-full bg-transparent text-xs outline-hidden placeholder:text-muted-foreground"
                        data-testid="templates-search-input"
                      />
                      {templateSearch && (
                        <button
                          type="button"
                          aria-label="Clear template search"
                          onClick={() => setTemplateSearch('')}
                          className="text-muted-foreground hover:text-foreground p-0.5 rounded cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="py-1">
                    {templateGroups.map(({ category, templates }) => (
                      <div key={category.id} className="mb-1" data-testid={`template-category-${category.id}`}>
                        <div className="px-2.5 py-1 text-[0.625rem] font-semibold text-muted-foreground uppercase tracking-wider bg-muted/40">
                          {category.label} ({templates.length})
                        </div>
                        {templates.map((tmpl) => (
                          <DropdownMenuItem
                            key={tmpl.id}
                            onSelect={() => {
                              pendingMenuActionRef.current = () =>
                                onAddTemplate({
                                  name: `Untitled.${tmpl.extensions[0]}`,
                                  language: tmpl.language,
                                  content: tmpl.content,
                                });
                            }}
                            data-testid={`toolbar-template-${tmpl.id}`}
                            className="flex items-center justify-between py-1.5 cursor-pointer text-xs"
                          >
                            <div className="flex flex-col">
                              <span className="font-medium">{tmpl.displayName}</span>
                              <span className="text-[0.625rem] text-muted-foreground truncate max-w-44">
                                {tmpl.description}
                              </span>
                            </div>
                            <span className="text-[0.6875rem] font-mono text-muted-foreground ml-2 shrink-0">
                              .{tmpl.extensions[0]}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </div>
                    ))}
                    {templateGroups.length === 0 && (
                      <div className="py-6 text-center text-xs text-muted-foreground">
                        No templates match "{templateSearch}"
                      </div>
                    )}
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      pendingMenuActionRef.current = onOpenNewFileDialog;
                    }}
                    className="text-xs text-primary font-medium cursor-pointer"
                    data-testid="toolbar-template-custom"
                  >
                    <FilePlus className="h-3.5 w-3.5 mr-2" />
                    Browse in New File Dialog...
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenFile}
                title="Open local file (Ctrl+O)"
                data-testid="open-file-btn"
              >
                <FolderOpen size={14} className="sm:mr-1" />
                <span className="hidden sm:inline">Open</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onSaveFile}
                title="Save / Download file (Ctrl+S)"
                data-testid="save-btn"
              >
                <Save size={14} className="sm:mr-1" />
                <span className="hidden sm:inline">Save</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onSaveAsFile}
                title="Save As... (Ctrl+Shift+S)"
                data-testid="save-as-btn"
              >
                <Download size={14} className="sm:mr-1" />
                <span className="hidden sm:inline">Save As...</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onCloseTab}
                title="Close tab (Alt+W)"
                data-testid="close-btn"
              >
                <X size={14} className="sm:mr-1" />
                <span className="hidden sm:inline">Close</span>
              </Button>
            </RibbonGroup>

            {/* SEARCH Group */}
            <RibbonGroup label="Search">
              <Button
                type="button"
                variant={showSearchDrawer ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onToggleSearchDrawer}
                title="Search across all files (Ctrl+Shift+F)"
                data-testid="search-in-files-btn"
              >
                <Search size={14} className="lg:mr-1" />
                <span className="hidden lg:inline">Search</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onFind}
                title="Find in file (Ctrl+F)"
              >
                <Search size={14} className="lg:mr-1" />
                <span className="hidden lg:inline">Find</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onReplace}
                title="Replace in file (Ctrl+H)"
              >
                <Replace size={14} className="lg:mr-1" />
                <span className="hidden lg:inline">Replace</span>
              </Button>
            </RibbonGroup>

            {/* LAYOUT Group */}
            <RibbonGroup label="Layout">
              <Button
                type="button"
                variant={splitActive && splitDirection === 'horizontal' ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => onSplit('horizontal')}
                title="Split Right side-by-side (Ctrl+\)"
                data-testid="split-right-btn"
              >
                <Columns2 size={14} className="md:mr-1" />
                <span className="hidden md:inline">Split →</span>
              </Button>

              <Button
                type="button"
                variant={splitActive && splitDirection === 'vertical' ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => onSplit('vertical')}
                title="Split Down stacked (Alt+Shift+\)"
                data-testid="split-down-btn"
              >
                <Rows2 size={14} className="md:mr-1" />
                <span className="hidden md:inline">Split ↓</span>
              </Button>

              <Button
                type="button"
                variant={wordWrap ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onToggleWrap}
                title="Toggle Word Wrap (Alt+Z)"
                data-testid="toggle-wrap-btn"
              >
                <WrapText size={14} className="md:mr-1" />
                <span className="hidden md:inline">Wrap</span>
              </Button>
            </RibbonGroup>

            {/* AUTOMATION Group */}
            <RibbonGroup label="Automation">
              <MacroToolbar {...macroToolbarProps} />
            </RibbonGroup>
          </>
        )}

        {activeTabId === 'edit' && (
          <>
            <RibbonGroup label="Search & Navigate">
              <Button
                type="button"
                variant={showSearchDrawer ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onToggleSearchDrawer}
                title="Search across all files (Ctrl+Shift+F)"
                data-testid="ribbon-search-in-files-btn"
              >
                <Search size={14} className="mr-1" />
                <span>Search in Files</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onFind}
                title="Find in file (Ctrl+F)"
              >
                <Search size={14} className="mr-1" />
                <span>Find</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onReplace}
                title="Replace in file (Ctrl+H)"
              >
                <Replace size={14} className="mr-1" />
                <span>Replace</span>
              </Button>
            </RibbonGroup>

            <RibbonGroup label="Compare">
              <Button
                type="button"
                variant={showDiffDialog ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenDiffDialog}
                title="Compare Files (Ctrl+Shift+D)"
                data-testid="diff-btn"
              >
                <GitCompare size={14} className="mr-1" />
                <span>Compare Files (Diff)</span>
              </Button>
            </RibbonGroup>

            <RibbonGroup label="Format & Selection">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => {
                  if (onFormatDocument) {
                    onFormatDocument();
                  } else {
                    macroToolbarProps.editor?.trigger('ribbon', 'editor.action.formatDocument', null);
                  }
                }}
                title="Format Document (Alt+Shift+F)"
                data-testid="format-document-btn"
              >
                <span>Format Document</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => {
                  macroToolbarProps.editor?.trigger('ribbon', 'editor.action.selectAll', null);
                }}
                title="Select All (Ctrl+A)"
              >
                <span>Select All</span>
              </Button>
            </RibbonGroup>
          </>
        )}

        {activeTabId === 'view' && (
          <>
            <RibbonGroup label="Split Panes">
              <Button
                type="button"
                variant={splitActive && splitDirection === 'horizontal' ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => onSplit('horizontal')}
                title="Split Right side-by-side (Ctrl+\)"
                data-testid="ribbon-view-split-right-btn"
              >
                <Columns2 size={14} className="mr-1" />
                <span>Split Right (Ctrl+\)</span>
              </Button>

              <Button
                type="button"
                variant={splitActive && splitDirection === 'vertical' ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => onSplit('vertical')}
                title="Split Down stacked (Alt+Shift+\)"
                data-testid="ribbon-view-split-down-btn"
              >
                <Rows2 size={14} className="mr-1" />
                <span>Split Down</span>
              </Button>
            </RibbonGroup>

            <RibbonGroup label="Layout & Tools">
              <Button
                type="button"
                variant={wordWrap ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onToggleWrap}
                title="Toggle Word Wrap (Alt+Z)"
                data-testid="ribbon-view-toggle-wrap-btn"
              >
                <WrapText size={14} className="mr-1" />
                <span>Wrap Text</span>
              </Button>

              <Button
                type="button"
                variant={showWorkspaceSidebar ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onToggleWorkspaceSidebar}
                title="Toggle Folder Workspace (Ctrl+Shift+B)"
                data-testid="toggle-workspace-btn"
              >
                <FolderOpen size={14} className="mr-1" />
                <span>Workspace</span>
              </Button>

              <Button
                type="button"
                variant={showOutlinePanel ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onToggleOutlinePanel}
                title="Toggle Symbol Outline (Ctrl+Shift+O)"
                data-testid="outline-btn"
              >
                <ListTree size={14} className="mr-1" />
                <span>Outline</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onEnterZenMode}
                title="Zen Mode (Ctrl+K Z)"
                data-testid="ribbon-view-zen-mode-btn"
              >
                <Maximize2 size={14} className="mr-1" />
                <span>Zen Mode</span>
              </Button>
            </RibbonGroup>

            <RibbonGroup label="Output">
              <Button
                type="button"
                variant={showExportDialog ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenExportDialog}
                title="Export / Print Document (Ctrl+Shift+E)"
                data-testid="ribbon-view-export-btn"
              >
                <Download size={14} className="mr-1" />
                <span>Export / Print</span>
              </Button>
            </RibbonGroup>
          </>
        )}

        {activeTabId === 'macro' && (
          <>
            <RibbonGroup label="Automation">
              <MacroToolbar {...macroToolbarProps} />
            </RibbonGroup>

            <RibbonGroup label="Scripts & Workers">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={macroToolbarProps.onOpenLibrary}
                title="Open Saved Macro Library"
                disabled={macroToolbarProps.disabled || macroToolbarProps.state !== 'idle'}
                data-testid="macro-tab-library-btn"
              >
                <span>Macro Library</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={macroToolbarProps.onOpenScriptRunner}
                title="Open Sandboxed Worker Script Runner"
                disabled={macroToolbarProps.disabled || macroToolbarProps.state !== 'idle'}
                data-testid="macro-tab-script-runner-btn"
              >
                <span>Script Runner</span>
              </Button>
            </RibbonGroup>
          </>
        )}

        {activeTabId === 'tools' && (
          <>
            <RibbonGroup label="Preferences">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                <span className="text-xs text-muted-foreground mr-0.5">Language:</span>
                <Select
                  value={currentLanguage || 'plaintext'}
                  onValueChange={onLanguageChange}
                >
                  <SelectTrigger className="w-28 h-8 text-xs" data-testid="language-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALL_LANGUAGES.map((lang) => (
                      <SelectItem
                        key={lang.id}
                        value={lang.id}
                        className="text-xs"
                        onPointerUp={() => {
                          if (lang.id === (currentLanguage || 'plaintext')) {
                            reselectHandledRef.current = true;
                            setTimeout(() => {
                              reselectHandledRef.current = false;
                            }, 0);
                            onLanguageChange(lang.id);
                          }
                        }}
                        onClick={() => {
                          if (reselectHandledRef.current) {
                            reselectHandledRef.current = false;
                            return;
                          }
                          if (lang.id === (currentLanguage || 'plaintext')) {
                            onLanguageChange(lang.id);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (
                            (e.key === 'Enter' || e.key === ' ') &&
                            lang.id === (currentLanguage || 'plaintext')
                          ) {
                            onLanguageChange(lang.id);
                          }
                        }}
                      >
                        {lang.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <span className="text-xs text-muted-foreground ml-1 mr-0.5">Font:</span>
                <Select
                  value={currentFontSize.toString()}
                  onValueChange={(val) => onFontSizeChange(Number(val))}
                >
                  <SelectTrigger className="w-16 h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="12">12</SelectItem>
                    <SelectItem value="14">14</SelectItem>
                    <SelectItem value="16">16</SelectItem>
                    <SelectItem value="18">18</SelectItem>
                    <SelectItem value="20">20</SelectItem>
                    <SelectItem value="24">24</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </RibbonGroup>

            <RibbonGroup label="Storage & Export">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 text-xs"
                    title="Data & Backup"
                    aria-label="Data & Backup"
                  >
                    <Download size={14} className="mr-1" />
                    <span>Backup / Restore</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onClick={onCreateBackup}>
                    <Download className="h-4 w-4 mr-2" />
                    Backup to File
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onRestoreClick}>
                    <Upload className="h-4 w-4 mr-2" />
                    Restore from File
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                variant={showExportDialog ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenExportDialog}
                title="Export / Print Document (Ctrl+Shift+E)"
                data-testid="ribbon-tools-export-btn"
              >
                <Download size={14} className="mr-1" />
                <span>Export</span>
              </Button>

              <Button
                type="button"
                variant={showDiffDialog ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenDiffDialog}
                title="Compare Files (Ctrl+Shift+D)"
                data-testid="ribbon-tools-diff-btn"
              >
                <GitCompare size={14} className="mr-1" />
                <span>Diff</span>
              </Button>
            </RibbonGroup>

            <RibbonGroup label="Canvas & Whiteboard">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-[1.875rem] px-2 text-xs gap-1.5"
                onClick={onNewWhiteboard}
                title="Create new Excalidraw Whiteboard (.excalidraw)"
                data-testid="ribbon-new-whiteboard-btn"
              >
                <PenTool size={14} className="mr-1" />
                <span>New Whiteboard</span>
              </Button>
            </RibbonGroup>
          </>
        )}

        {activeTabId === 'help' && (
          <>
            <RibbonGroup label="Documentation">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => onOpenHelp('overview')}
                title="Manual & Help (/help)"
                data-testid="ribbon-help-guide-btn"
              >
                <HelpCircle size={14} className="mr-1" />
                <span>Help / Man Pages</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenWelcome}
                title="First-Time Welcome & Onboarding Guide"
                data-testid="welcome-guide-btn"
              >
                <Sparkles size={14} className="mr-1 text-primary" />
                <span>Welcome Guide</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => onOpenPatchNotes?.()}
                title="What's New in this update (/whatsnew)"
                data-testid="whats-new-btn"
              >
                <Sparkles size={14} className="mr-1 text-primary" />
                <span>What&apos;s New</span>
              </Button>

              {mcpConnectionState === 'connected' ? (
                <Button
                  type="button"
                  variant={showMcpDrawer ? 'secondary' : 'outline'}
                  size="sm"
                  className={`h-8 px-2 text-xs whitespace-nowrap ${
                    showMcpDrawer ? 'border-emerald-500/60 bg-emerald-500/10 text-foreground' : ''
                  }`}
                  onClick={() => onToggleMcpDrawer?.()}
                  title="Local MCP connected — toggle Local MCP drawer"
                  data-testid="ribbon-local-mcp-btn"
                  aria-pressed={showMcpDrawer}
                >
                  <span
                    className="h-2 w-2 rounded-full bg-emerald-500 mr-1.5 shrink-0"
                    aria-hidden="true"
                  />
                  <Plug size={14} className="mr-1 text-emerald-600 dark:text-emerald-400" />
                  <span>Local MCP</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-2 text-xs whitespace-nowrap"
                  disabled={!MCP_SETUP_ENABLED}
                  onClick={() => {
                    if (MCP_SETUP_ENABLED) onOpenMcpSetup?.();
                  }}
                  title={
                    MCP_SETUP_ENABLED
                      ? 'Step-by-step MCP setup guide and AI agent prompt'
                      : 'MCP Setup (Coming Soon): step-by-step device setup and AI agent prompt'
                  }
                  data-testid="ribbon-mcp-setup-btn"
                >
                  <Plug size={14} className="mr-1" />
                  <span>{MCP_SETUP_ENABLED ? 'MCP Setup' : 'MCP Setup (Soon)'}</span>
                </Button>
              )}
            </RibbonGroup>

            <RibbonGroup label="Application">
              <Button
                type="button"
                variant={isAppInstalled ? "ghost" : "outline"}
                size="sm"
                className={`h-8 px-2.5 text-xs font-medium transition-colors ${
                  isAppInstalled ? 'text-muted-foreground hover:text-foreground' : 'hover:bg-primary/10 hover:border-primary/50 text-foreground'
                }`}
                onClick={onInstallApp}
                title={isAppInstalled ? "Oh My NotepadXX is installed on your device" : canInstallApp ? "Install Oh My NotepadXX App (Prompt Ready)" : "Install / Download Oh My NotepadXX App (PWA)"}
                data-testid="ribbon-install-app-btn"
              >
                {isAppInstalled ? (
                  <>
                    <CheckCircle size={14} className="mr-1.5 text-emerald-500" />
                    <span>App Installed</span>
                  </>
                ) : (
                  <>
                    <Download size={14} className="mr-1.5 text-primary" />
                    <span>Download App</span>
                  </>
                )}
              </Button>

              {onOpenOfflineModal && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs font-medium hover:bg-primary/10 hover:border-primary/50 text-foreground"
                  onClick={onOpenOfflineModal}
                  title="Download full offline package (fonts, locales, and assets) for complete offline use"
                  data-testid="ribbon-offline-cache-btn"
                >
                  <Download size={14} className="mr-1.5 text-primary" />
                  <span>Offline Assets</span>
                </Button>
              )}
            </RibbonGroup>

            <RibbonGroup label="Updates">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs font-medium"
                onClick={onCheckForUpdate}
                disabled={isCheckingUpdate}
                title="Check for application updates"
                data-testid="ribbon-check-for-update-btn"
              >
                <RefreshCw
                  size={14}
                  className={`mr-1.5 ${isCheckingUpdate ? 'animate-spin text-primary' : 'text-primary'}`}
                />
                <span>{isCheckingUpdate ? 'Checking...' : 'Check for Update'}</span>
              </Button>
            </RibbonGroup>

            <RibbonGroup label="About">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={onOpenAbout}
                title="About Oh My NotepadXX"
                data-testid="ribbon-help-about-btn"
              >
                <Info size={14} className="mr-1" />
                <span>About</span>
              </Button>
            </RibbonGroup>
          </>
        )}
        </div>

        {/* Right scroll fade indicator */}
        <div
          data-testid="ribbon-scroll-fade-right"
          aria-hidden="true"
          className={`pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-background via-background/80 to-transparent z-10 transition-opacity duration-200 ${
            canScrollRight ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    </div>
  );
}
