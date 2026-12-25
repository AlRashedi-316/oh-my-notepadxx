import { useMemo, useCallback } from 'react';
import type * as monacoType from 'monaco-editor';
import type { ParsedCommand } from '../lib/commands';
import { ALL_TEMPLATE_METADATA, getMarkdownVariantMeta } from '../templates/metadata';
import { LANGUAGES, normalizeLanguageId, downloadFileName } from '../lib/languages';
import type { QuickSlashAction } from './useShortcuts';
import type { LayoutState, PaneId } from '../lib/panes';

type TemplatesModule = typeof import('../templates');
let cachedTemplatesModulePromise: Promise<TemplatesModule> | null = null;

function loadTemplatesModule(): Promise<TemplatesModule> {
  if (!cachedTemplatesModulePromise) {
    cachedTemplatesModulePromise = import('../templates').catch((err) => {
      cachedTemplatesModulePromise = null;
      throw err;
    });
  }
  return cachedTemplatesModulePromise;
}

const BASE_TEMPLATE_METADATA = ALL_TEMPLATE_METADATA.filter(
  (t) => t.id !== 'mermaid' && !t.id.startsWith('markdown-')
);

export type CommandKind = ParsedCommand['kind'];

export type CommandHandler<K extends CommandKind> = (
  cmd: Extract<ParsedCommand, { kind: K }>
) => void | Promise<void>;

export type CommandMap = {
  [K in CommandKind]: CommandHandler<K>;
};

export interface UseCommandMapOptions {
  mutationGateRef: React.RefObject<boolean>;
  activeTabId: number;
  layout: LayoutState;
  editorsRef: React.RefObject<Record<PaneId, monacoType.editor.IStandaloneCodeEditor | null>>;
  setHelpTopic: (topic: string) => void;
  setShowHelpDialog: (show: boolean) => void;
  addTab: () => void;
  addFileWithTemplate: (file: { name: string; language: string; content: string }) => void;
  addWhiteboardTab: () => void;
  closeTab: (id: number) => Promise<void> | void;
  setQuickSlashAction: (action: QuickSlashAction) => void;
  saveSetting: (key: string, value: unknown) => Promise<unknown>;
  showAlertMessage: (msg: string, type?: 'error' | 'success') => void;
  setShowNewFileDialog: (show: boolean) => void;
  setSearchInitialQuery: (query: string) => void;
  setShowSearchDrawer: React.Dispatch<React.SetStateAction<boolean>>;
  handleSideBySidePreview: () => void;
  handleToggleMarkdownPreview: (paneId?: PaneId) => void;
  handleOpenClick: () => void | Promise<void>;
  downloadFile: () => void | Promise<void>;
  handleSplit: (direction: 'horizontal' | 'vertical') => void | Promise<void>;
  handleCloseSplit: () => void;
  handleSwapPanes: () => void;
  handleToggleWrap: (paneId?: PaneId) => void;
  setShowScriptRunner: (show: boolean) => void;
  setShowAbout: (show: boolean) => void;
  setShowDiffDialog: (show: boolean) => void;
  setShowExportDialog: (show: boolean) => void;
  setShowWorkspaceSidebar: React.Dispatch<React.SetStateAction<boolean>>;
  handleClearWorkspace: () => Promise<void> | void;
  setShowOutlinePanel: React.Dispatch<React.SetStateAction<boolean>>;
  createBackup: () => void | Promise<void>;
  handleRestoreClick: () => void;
  setShowWelcomeModal: (show: boolean) => void;
  setShowPatchNotesModal?: (show: boolean) => void;
  installApp: () => Promise<void> | void;
  handleOpenRenameDialog?: (tabId: number) => void;
  handleOpenSaveAsDialog?: (tabId?: number) => void;
}

export function useCommandMap(options: UseCommandMapOptions) {
  const {
    mutationGateRef,
    activeTabId,
    layout,
    editorsRef,
    setHelpTopic,
    setShowHelpDialog,
    addTab,
    addFileWithTemplate,
    addWhiteboardTab,
    closeTab,
    handleOpenRenameDialog,
    handleOpenSaveAsDialog,
    setQuickSlashAction,
    saveSetting,
    showAlertMessage,
    setShowNewFileDialog,
    setSearchInitialQuery,
    setShowSearchDrawer,
    handleSideBySidePreview,
    handleToggleMarkdownPreview,
    handleOpenClick,
    downloadFile,
    handleSplit,
    handleCloseSplit,
    handleSwapPanes,
    handleToggleWrap,
    setShowScriptRunner,
    setShowAbout,
    setShowDiffDialog,
    setShowExportDialog,
    setShowWorkspaceSidebar,
    handleClearWorkspace,
    setShowOutlinePanel,
    createBackup,
    handleRestoreClick,
    setShowWelcomeModal,
    setShowPatchNotesModal,
    installApp,
  } = options;

  const commandMap: CommandMap = useMemo(() => ({
    help: (cmd) => {
      setHelpTopic(cmd.topic || 'overview');
      setShowHelpDialog(true);
    },
    man: (cmd) => {
      setHelpTopic(cmd.topic || 'overview');
      setShowHelpDialog(true);
    },
    new: (cmd) => {
      if (!cmd.language) {
        addTab();
        return;
      }
      const rawLanguage = cmd.language;
      const language = normalizeLanguageId(rawLanguage);
      const hasTemplate =
        BASE_TEMPLATE_METADATA.some((t) => t.language === language) ||
        Boolean(getMarkdownVariantMeta(rawLanguage));
      if (hasTemplate) {
        return loadTemplatesModule().then(
          ({ TEMPLATES, getMarkdownVariant }) => {
            const template = TEMPLATES.find((t) => t.language === language) || getMarkdownVariant(rawLanguage);
            if (template) {
              addFileWithTemplate({
                name: `Untitled.${template.extensions[0]}`,
                language: template.language,
                content: template.content,
              });
            }
          },
          () => {
            showAlertMessage('Failed to load starter templates.');
          }
        );
      }
      if (LANGUAGES.some((l) => l.id === language)) {
        addFileWithTemplate({
          name: downloadFileName('Untitled', language),
          language,
          content: '',
        });
      } else {
        showAlertMessage(
          `Unknown language or template: ${rawLanguage}. Choose a language in /template or use /newfile.`
        );
      }
    },
    close: () => {
      void closeTab(activeTabId);
    },
    rename: () => {
      handleOpenRenameDialog?.(activeTabId);
    },
    slash: (cmd) => {
      setQuickSlashAction(cmd.action);
      void saveSetting('quickSlashAction', cmd.action);
      showAlertMessage(`Quick slash (/) action configured to: ${cmd.action}`, 'success');
    },
    invalid: (cmd) => {
      showAlertMessage(cmd.message);
    },
    newfile: () => {
      setShowNewFileDialog(true);
    },
    template: (cmd) => {
      const templateId = cmd.templateId;
      if (!templateId) {
        setShowNewFileDialog(true);
        return;
      }
      const lowerId = templateId.toLowerCase();
      const hasTemplate =
        BASE_TEMPLATE_METADATA.some(
          (t) =>
            t.id.toLowerCase() === lowerId ||
            t.language.toLowerCase() === lowerId ||
            t.extensions.some((ext) => ext.toLowerCase() === lowerId)
        ) || Boolean(getMarkdownVariantMeta(templateId));
      if (!hasTemplate) {
        showAlertMessage(`Unknown template: ${templateId}. Use /template to browse all templates.`);
        return;
      }
      return loadTemplatesModule().then(
        ({ TEMPLATES, getMarkdownVariant }) => {
          const tmpl =
            TEMPLATES.find(
              (t) =>
                t.id.toLowerCase() === lowerId ||
                t.language.toLowerCase() === lowerId ||
                t.extensions.some((ext) => ext.toLowerCase() === lowerId)
            ) || getMarkdownVariant(templateId);
          if (tmpl) {
            addFileWithTemplate({
              name: `Untitled.${tmpl.extensions[0]}`,
              language: tmpl.language,
              content: tmpl.content,
            });
            return;
          }
          showAlertMessage(`Unknown template: ${templateId}. Use /template to browse all templates.`);
        },
        () => {
          showAlertMessage('Failed to load starter templates.');
        }
      );
    },
    search: (cmd) => {
      if (cmd.query) {
        setSearchInitialQuery(cmd.query);
      }
      setShowSearchDrawer(true);
    },
    preview: (cmd) => {
      if (cmd.side) {
        handleSideBySidePreview();
      } else {
        handleToggleMarkdownPreview();
      }
    },
    open: () => {
      void handleOpenClick();
    },
    save: () => {
      void downloadFile();
    },
    saveas: () => {
      handleOpenSaveAsDialog?.(activeTabId);
    },
    split: (cmd) => {
      void handleSplit(cmd.direction);
    },
    'close-split': () => {
      handleCloseSplit();
    },
    swap: () => {
      handleSwapPanes();
    },
    wrap: () => {
      handleToggleWrap();
    },
    monaco: () => {
      const editor = editorsRef.current?.[layout.focused] || editorsRef.current?.a;
      if (editor) {
        editor.trigger('commandBar', 'editor.action.quickCommand', null);
      }
    },
    scripts: () => {
      setShowScriptRunner(true);
    },
    whiteboard: () => {
      addWhiteboardTab();
    },
    about: () => {
      setShowAbout(true);
    },
    diff: () => {
      setShowDiffDialog(true);
    },
    export: () => {
      setShowExportDialog(true);
    },
    workspace: () => {
      setShowWorkspaceSidebar((v) => !v);
    },
    'clear-workspace': () => {
      void handleClearWorkspace();
    },
    outline: () => {
      setShowOutlinePanel((v) => !v);
    },
    backup: () => {
      void createBackup();
    },
    restore: () => {
      handleRestoreClick();
    },
    welcome: () => {
      setShowWelcomeModal(true);
    },
    whatsnew: () => {
      setShowPatchNotesModal?.(true);
    },
    install: () => {
      void installApp();
    },
    download: () => {
      void installApp();
    },
    unknown: (cmd) => {
      showAlertMessage(`Unknown command: "${cmd.raw}". Try /help for manual.`, 'error');
    },
  }), [
    setHelpTopic,
    setShowHelpDialog,
    addFileWithTemplate,
    showAlertMessage,
    addTab,
    closeTab,
    handleOpenRenameDialog,
    handleOpenSaveAsDialog,
    activeTabId,
    setQuickSlashAction,
    saveSetting,
    setShowNewFileDialog,
    setSearchInitialQuery,
    setShowSearchDrawer,
    handleSideBySidePreview,
    handleToggleMarkdownPreview,
    handleOpenClick,
    downloadFile,
    handleSplit,
    handleCloseSplit,
    handleSwapPanes,
    handleToggleWrap,
    editorsRef,
    layout.focused,
    setShowScriptRunner,
    addWhiteboardTab,
    setShowAbout,
    setShowDiffDialog,
    setShowExportDialog,
    setShowWorkspaceSidebar,
    handleClearWorkspace,
    setShowOutlinePanel,
    createBackup,
    handleRestoreClick,
    setShowWelcomeModal,
    setShowPatchNotesModal,
    installApp,
  ]);

  const executeCommand = useCallback(
    (cmd: ParsedCommand) => {
      if (mutationGateRef.current) return;
      const handler = commandMap[cmd.kind] as ((c: ParsedCommand) => void | Promise<void>) | undefined;
      if (handler) {
        return handler(cmd);
      }
    },
    [commandMap, mutationGateRef]
  );

  return {
    commandMap,
    executeCommand,
  };
}
