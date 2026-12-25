/**
 * Oh My NotepadXX — HelpDialog man-page viewer.
 * Spacious, resizable/maximizable, categorized, with font-size controls and semantic typography.
 */

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { ScrollArea } from './ui/scroll-area';
import { TOPICS, getTopic, type HelpTopic, TOPIC_CATEGORIES } from '../help/topics';
import { SHORTCUTS } from '../lib/shortcuts';
import { BookOpen, Search, Maximize2, Minimize2, RotateCcw, Download, CheckCircle } from 'lucide-react';

export interface HelpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTopic?: string;
  isAppInstalled?: boolean;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
}



const DEFAULT_FONT_SIZE = 13;
const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 20;

function renderContentWithLinks(content: string) {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = content.split(urlRegex);
  return parts.map((part, index) => {
    if (index % 2 === 1) {
      const stripped = part.replace(/[.,;:!?)]+$/, '');
      const trailing = part.slice(stripped.length);
      return (
        <span key={index}>
          <a
            href={stripped}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline hover:text-primary/80 transition-colors"
          >
            {stripped}
          </a>
          {trailing}
        </span>
      );
    }
    return part;
  });
}

export function HelpDialog({
  open,
  onOpenChange,
  initialTopic,
  isAppInstalled = false,
  canInstallApp = false,
  onInstallApp,
}: HelpDialogProps) {
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [isMaximized, setIsMaximized] = useState(false);
  const [fontSize, setFontSize] = useState(DEFAULT_FONT_SIZE);
  const [mobileTab, setMobileTab] = useState<'topics' | 'content'>('topics');

  const activeTopicId = selectedTopicId ?? initialTopic ?? 'overview';
  const activeTopic: HelpTopic = getTopic(activeTopicId) || TOPICS[0];

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      setSelectedTopicId(null);
      setFilter('');
      setMobileTab('topics');
    }
    onOpenChange(newOpen);
  };

  const handleFontDecrease = () => {
    setFontSize((prev) => Math.max(MIN_FONT_SIZE, prev - 1));
  };

  const handleFontIncrease = () => {
    setFontSize((prev) => Math.min(MAX_FONT_SIZE, prev + 1));
  };

  const handleFontReset = () => {
    setFontSize(DEFAULT_FONT_SIZE);
  };

  // [Sprint 4 - F17] Deep content-aware search filter
  const normalizedFilter = filter.trim().toLowerCase();
  const filteredTopics = TOPICS.filter((t) => {
    if (!normalizedFilter) return true;
    return (
      t.id.toLowerCase().includes(normalizedFilter) ||
      t.name.toLowerCase().includes(normalizedFilter) ||
      t.synopsis.toLowerCase().includes(normalizedFilter) ||
      t.description.toLowerCase().includes(normalizedFilter) ||
      t.sections.some(
        (s) =>
          s.title.toLowerCase().includes(normalizedFilter) ||
          s.content.toLowerCase().includes(normalizedFilter)
      )
    );
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className={`flex flex-col p-0 overflow-hidden transition-all duration-200 ${
          isMaximized
            ? 'w-[calc(100%-1rem)] max-w-[calc(100%-1rem)] h-[calc(100%-2rem)] sm:max-w-[calc(100%-1rem)]'
            : 'w-[calc(100%-2rem)] max-w-5xl max-h-[45rem] h-[42rem] sm:max-w-5xl'
        }`}
        data-testid="help-dialog"
      >
        <DialogHeader className="px-6 py-3 border-b flex flex-row items-center justify-between space-y-0 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-bold">
            <BookOpen className="h-5 w-5 text-primary shrink-0" />
            <span>Oh My NotepadXX Manual Pages</span>
          </DialogTitle>

          <div className="flex items-center gap-1.5 mr-2">
            {/* Font Size Adjusters */}
            <div className="flex items-center bg-muted/60 rounded-md p-0.5 border text-xs mr-2">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-6 w-6 text-xs font-bold"
                onClick={handleFontDecrease}
                title="Decrease font size (A-)"
                disabled={fontSize <= MIN_FONT_SIZE}
                data-testid="help-font-dec"
              >
                A-
              </Button>
              <button
                type="button"
                className="px-1.5 py-0.5 text-[0.6875rem] font-mono text-muted-foreground hover:text-foreground cursor-pointer flex items-center gap-0.5"
                onClick={handleFontReset}
                title="Reset font size to default"
                data-testid="help-font-reset"
              >
                <span>{fontSize}px</span>
                {fontSize !== DEFAULT_FONT_SIZE && <RotateCcw className="h-2.5 w-2.5 opacity-70" />}
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-6 w-6 text-xs font-bold"
                onClick={handleFontIncrease}
                title="Increase font size (A+)"
                disabled={fontSize >= MAX_FONT_SIZE}
                data-testid="help-font-inc"
              >
                A+
              </Button>
            </div>

            {/* Install / Download App Button */}
            {onInstallApp && (
              <Button
                type="button"
                variant={isAppInstalled ? "ghost" : "outline"}
                size="sm"
                className={`h-7 px-2.5 text-xs font-medium mr-1.5 gap-1.5 ${
                  isAppInstalled ? 'text-muted-foreground' : 'hover:bg-primary/10 hover:border-primary/50 text-foreground'
                }`}
                onClick={onInstallApp}
                title={isAppInstalled ? "Oh My NotepadXX is installed on your device" : canInstallApp ? "Install Oh My NotepadXX App (Prompt Ready)" : "Install / Download Oh My NotepadXX App (PWA)"}
                data-testid="help-install-app-btn"
              >
                {isAppInstalled ? (
                  <>
                    <CheckCircle className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    <span className="hidden sm:inline">Installed</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span>Download App</span>
                  </>
                )}
              </Button>
            )}

            {/* Maximize / Restore Toggle */}
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="h-7 w-7"
              onClick={() => setIsMaximized((prev) => !prev)}
              title={isMaximized ? 'Restore size' : 'Maximize window'}
              data-testid="help-maximize-btn"
            >
              {isMaximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </DialogHeader>

        {/* Narrow-screen mobile topic navigation tabs */}
        <div className="flex sm:hidden border-b bg-muted/40 p-1.5 gap-1 shrink-0">
          <Button
            type="button"
            variant={mobileTab === 'topics' ? 'secondary' : 'ghost'}
            size="sm"
            className="flex-1 text-xs h-7"
            onClick={() => setMobileTab('topics')}
          >
            Topics List
          </Button>
          <Button
            type="button"
            variant={mobileTab === 'content' ? 'secondary' : 'ghost'}
            size="sm"
            className="flex-1 text-xs h-7 truncate"
            onClick={() => setMobileTab('content')}
          >
            {activeTopic.id}
          </Button>
        </div>

        <div className="flex flex-1 overflow-hidden min-h-0">
          {/* Topic Navigation Sidebar */}
          <div className={`${mobileTab === 'topics' ? 'flex' : 'hidden'} sm:flex w-full sm:w-64 border-r flex-col bg-muted/20 shrink-0 min-h-0`}>
            <div className="p-3 border-b shrink-0">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Filter topics..."
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  className="pl-8 h-9 text-xs"
                />
              </div>
            </div>

            <ScrollArea className="flex-1 min-h-0 p-2">
              {filter.trim() ? (
                <div className="space-y-1">
                  {filteredTopics.map((topic) => (
                    <Button
                      key={topic.id}
                      type="button"
                      variant={activeTopicId === topic.id ? 'secondary' : 'ghost'}
                      size="sm"
                      className="w-full justify-start text-xs font-mono truncate h-7 px-2"
                      onClick={() => {
                        setSelectedTopicId(topic.id);
                        setMobileTab('content');
                      }}
                      data-testid={`help-topic-btn-${topic.id}`}
                    >
                      {topic.id}
                    </Button>
                  ))}
                  {filteredTopics.length === 0 && (
                    <div className="p-3 text-xs text-muted-foreground text-center">
                      No matching topics
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {TOPIC_CATEGORIES.map((category) => {
                    const topicsInCategory = category.topicIds
                      .map((id) => TOPICS.find((t) => t.id === id))
                      .filter((t): t is HelpTopic => t !== undefined);

                    return (
                      <div key={category.name} className="space-y-1">
                        <div className="px-2 py-0.5 text-[0.625rem] font-bold tracking-wider text-muted-foreground uppercase">
                          {category.name}
                        </div>
                        {topicsInCategory.map((topic) => (
                          <Button
                            key={topic.id}
                            type="button"
                            variant={activeTopicId === topic.id ? 'secondary' : 'ghost'}
                            size="sm"
                            className="w-full justify-start text-xs font-mono truncate h-7 px-2"
                            onClick={() => {
                              setSelectedTopicId(topic.id);
                              setMobileTab('content');
                            }}
                            data-testid={`help-topic-btn-${topic.id}`}
                          >
                            {topic.id}
                          </Button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>

          {/* Man-Page Body */}
          <ScrollArea
            className={`${mobileTab === 'content' ? 'block' : 'hidden'} sm:block flex-1 min-h-0 p-4 sm:p-6 font-mono leading-relaxed bg-background`}
          >
            <div
              className="max-w-3xl space-y-6 select-text"
              data-testid="help-topic-content"
              style={{ fontSize: `${fontSize / 16}rem` }}
            >
              {/* Mobile Back Button */}
              <div className="sm:hidden pb-2 border-b flex items-center justify-between">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs h-7"
                  onClick={() => setMobileTab('topics')}
                >
                  ← Back to Topics
                </Button>
                <span className="text-xs text-muted-foreground font-mono">{activeTopic.id}</span>
              </div>
              {/* NAME */}
              <div>
                <h3 className="font-bold text-primary tracking-wider uppercase mb-1.5 text-[0.75rem] flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary/70" />
                  NAME
                </h3>
                <p className="text-foreground pl-3 font-semibold text-[0.875rem]">{activeTopic.name}</p>
              </div>

              {/* SYNOPSIS */}
              <div>
                <h3 className="font-bold text-primary tracking-wider uppercase mb-1.5 text-[0.75rem] flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary/70" />
                  SYNOPSIS
                </h3>
                <div className="bg-muted/70 p-3 rounded font-mono text-[0.8125rem] border border-border/50 text-foreground overflow-x-auto whitespace-pre-wrap">
                  {activeTopic.synopsis}
                </div>
              </div>

              {/* DESCRIPTION */}
              <div>
                <h3 className="font-bold text-primary tracking-wider uppercase mb-1.5 text-[0.75rem] flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary/70" />
                  DESCRIPTION
                </h3>
                <p className="text-muted-foreground whitespace-pre-line pl-3 leading-relaxed">{activeTopic.description}</p>
              </div>

              {/* SECTIONS */}
              {activeTopic.sections.map((section, idx) => (
                <div key={idx}>
                  <h3 className="font-bold text-primary tracking-wider uppercase mb-1.5 text-[0.75rem] flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary/70" />
                    {section.title}
                  </h3>
                  {activeTopic.id === 'shortcuts' && section.title.includes('SHORTCUTS') ? (
                    <div className="space-y-1.5 pt-1">
                      {SHORTCUTS.map((s, sIdx) => (
                        <div
                          key={sIdx}
                          className="flex items-center justify-between py-1 px-2 rounded hover:bg-muted/40 border border-transparent hover:border-border/40 gap-2"
                        >
                          <div className="flex items-center gap-2 shrink-0">
                            <kbd className="px-1.5 py-0.5 text-[0.75rem] bg-muted border rounded shadow-xs font-mono font-medium text-foreground">
                              {s.keys}
                            </kbd>
                            <span className="font-medium text-foreground">{s.label}</span>
                            <span className="text-[0.75rem] text-muted-foreground uppercase tracking-wider hidden sm:inline">
                              ({s.group})
                            </span>
                          </div>
                          <span className="text-muted-foreground text-[0.75rem] truncate text-right">
                            {s.description}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <pre className="text-muted-foreground whitespace-pre-wrap pl-3 font-mono leading-relaxed">
                      {renderContentWithLinks(section.content)}
                    </pre>
                  )}
                </div>
              ))}

              {/* SEE ALSO */}
              {activeTopic.seeAlso.length > 0 && (
                <div>
                  <h3 className="font-bold text-primary tracking-wider uppercase mb-1.5 text-[0.75rem] flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary/70" />
                    SEE ALSO
                  </h3>
                  <div className="pl-3 flex flex-wrap gap-2">
                    {activeTopic.seeAlso.map((relId) => (
                      <Button
                        key={relId}
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 font-mono text-primary underline"
                        onClick={() => {
                          setSelectedTopicId(relId);
                          setMobileTab('content');
                        }}
                      >
                        {relId}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  );
}
