/**
 * Oh My NotepadXX — New File Dialog with language detection, explicit template selection, and previews.
 */

import React, { useState, useId, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { Checkbox } from './ui/checkbox';
import { Label } from './ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectSeparator,
  SelectGroup,
  SelectLabel,
} from './ui/select';
import { detectLanguage, languageLabel } from '../lib/languages';
import { TEMPLATES, templateFor, MARKDOWN_VARIANTS, mermaidTemplate, ALL_AVAILABLE_TEMPLATES } from '../templates';
import type { Template } from '../templates/types';
import { FileCode, Sparkles } from 'lucide-react';

import { validateFileName } from './new-file-dialog-helpers';

export interface NewFileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (file: { name: string; language: string; content: string }) => void;
}

export function NewFileDialog({ open, onOpenChange, onCreate }: NewFileDialogProps) {
  const [fileName, setFileName] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [selectedTemplateMode, setSelectedTemplateMode] = useState<string>('auto');
  const [userToggledTemplate, setUserToggledTemplate] = useState<boolean | null>(null);
  const pendingFileRef = useRef<{ name: string; language: string; content: string } | null>(null);

  const filenameId = useId();
  const templateSelectId = useId();
  const checkboxId = useId();

  // Determine active template and language
  const detectedLanguageId = detectLanguage(fileName) || 'plaintext';
  const autoTemplate = templateFor(detectedLanguageId);

  let activeTemplate: Template | undefined;
  if (selectedTemplateMode === 'none') {
    activeTemplate = undefined;
  } else if (selectedTemplateMode === 'auto') {
    activeTemplate = autoTemplate;
  } else {
    activeTemplate = ALL_AVAILABLE_TEMPLATES.find((t) => t.id === selectedTemplateMode);
  }

  const effectiveLanguageId =
    activeTemplate && selectedTemplateMode !== 'auto'
      ? activeTemplate.language
      : detectedLanguageId;

  const hasTemplate = Boolean(activeTemplate);
  const useTemplate = hasTemplate && (userToggledTemplate !== null ? userToggledTemplate : true);

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      setFileName('');
      setValidationError(null);
      setSelectedTemplateMode('auto');
      setUserToggledTemplate(null);
    }
    onOpenChange(newOpen);
  };

  const handleTemplateSelectChange = (value: string) => {
    setSelectedTemplateMode(value);
    if (value !== 'auto' && value !== 'none') {
      const tmpl = ALL_AVAILABLE_TEMPLATES.find((t) => t.id === value);
      if (tmpl) {
        // If filename is empty or Untitled without extension, suggest filename
        if (!fileName || /^Untitled(\.\w+)?$/i.test(fileName.trim())) {
          const suggested = `Untitled.${tmpl.extensions[0]}`;
          setFileName(suggested);
          setValidationError(validateFileName(suggested));
        }
      }
    }
  };

  const handleFileNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setFileName(nextVal);
    setValidationError(validateFileName(nextVal));
  };

  const handleCreate = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (pendingFileRef.current) return;
    const err = validateFileName(fileName);
    if (err) {
      setValidationError(err);
      return;
    }
    let finalName = fileName.trim();
    if (!finalName) {
      if (activeTemplate && activeTemplate.extensions.length > 0) {
        finalName = `Untitled.${activeTemplate.extensions[0]}`;
      } else {
        finalName = 'Untitled';
      }
    }

    const finalLanguage = effectiveLanguageId;
    const finalContent = useTemplate && activeTemplate ? activeTemplate.content : '';

    setFileName('');
    setValidationError(null);
    setSelectedTemplateMode('auto');
    setUserToggledTemplate(null);

    pendingFileRef.current = {
      name: finalName,
      language: finalLanguage,
      content: finalContent,
    };
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[30rem]" onCloseAutoFocus={(event) => {
        const file = pendingFileRef.current;
        if (!file) return;
        event.preventDefault();
        pendingFileRef.current = null;
        onCreate(file);
      }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleCreate(e);
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileCode className="h-5 w-5 text-primary" />
              <span>New File</span>
            </DialogTitle>
            <DialogDescription>
              Create a new file with optional language template boilerplate.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3.5 py-3">
            {/* Template Selector Dropdown */}
            <div className="space-y-1.5">
              <Label htmlFor={templateSelectId} className="text-xs font-medium flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                <span>Starter Template</span>
              </Label>
              <Select
                value={selectedTemplateMode}
                onValueChange={handleTemplateSelectChange}
              >
                <SelectTrigger
                  id={templateSelectId}
                  type="button"
                  className="w-full text-xs h-9"
                  data-testid="new-file-template-select"
                >
                  <SelectValue placeholder="Select template..." />
                </SelectTrigger>
                <SelectContent className="max-h-[18.75rem]">
                  <SelectItem value="auto" data-testid="template-option-auto" className="text-xs font-medium">
                    ⚡ Auto-detect from filename extension
                  </SelectItem>
                  <SelectItem value="none" data-testid="template-option-none" className="text-xs text-muted-foreground">
                    ∅ None (Empty / Blank file)
                  </SelectItem>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel className="text-[0.625rem] font-semibold text-muted-foreground uppercase tracking-wider">
                      Markdown Boilerplates
                    </SelectLabel>
                    {MARKDOWN_VARIANTS.map((tmpl) => (
                      <SelectItem
                        key={tmpl.id}
                        value={tmpl.id}
                        data-testid={`template-option-${tmpl.id}`}
                        className="text-xs"
                      >
                        <div className="flex items-center justify-between w-full gap-2">
                          <span className="font-medium">{tmpl.displayName}</span>
                          <span className="text-[0.6875rem] font-mono text-muted-foreground">
                            (.{tmpl.extensions.join(', .')})
                          </span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel className="text-[0.625rem] font-semibold text-muted-foreground uppercase tracking-wider">
                      Standard Language Templates
                    </SelectLabel>
                    {TEMPLATES.map((tmpl) => (
                      <SelectItem
                        key={tmpl.id}
                        value={tmpl.id}
                        data-testid={`template-option-${tmpl.id}`}
                        className="text-xs"
                      >
                        <div className="flex items-center justify-between w-full gap-2">
                          <span className="font-medium">{tmpl.displayName}</span>
                          <span className="text-[0.6875rem] font-mono text-muted-foreground">
                            (.{tmpl.extensions.join(', .')})
                          </span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel className="text-[0.625rem] font-semibold text-muted-foreground uppercase tracking-wider">
                      Diagram & Visual Templates
                    </SelectLabel>
                    <SelectItem
                      value={mermaidTemplate.id}
                      data-testid={`template-option-${mermaidTemplate.id}`}
                      className="text-xs"
                    >
                      <div className="flex items-center justify-between w-full gap-2">
                        <span className="font-medium">{mermaidTemplate.displayName}</span>
                        <span className="text-[0.6875rem] font-mono text-muted-foreground">
                          (.{mermaidTemplate.extensions.join(', .')})
                        </span>
                      </div>
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {/* Filename Input */}
            <div className="space-y-1.5">
              <Label htmlFor={filenameId} className="text-xs font-medium">Filename</Label>
              <Input
                id={filenameId}
                data-testid="new-file-name-input"
                placeholder="e.g., app.py, index.html, styles.css"
                value={fileName}
                onChange={handleFileNameChange}
                className={`h-9 text-xs ${validationError ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                autoFocus
              />
              {validationError && (
                <p data-testid="new-file-validation-error" className="text-[0.6875rem] text-destructive">
                  {validationError}
                </p>
              )}
            </div>

            {/* Detected / Selected Language Badge */}
            <div className="flex items-center justify-between text-xs px-1">
              <span className="text-muted-foreground">Target language:</span>
              <Badge variant="secondary" data-testid="new-file-detected-lang" className="text-xs">
                {languageLabel(effectiveLanguageId)}
              </Badge>
            </div>

            {/* Template Checkbox */}
            <div className="flex items-start space-x-2 pt-1 border-t">
              <Checkbox
                id={checkboxId}
                data-testid="new-file-template-checkbox"
                checked={useTemplate && hasTemplate}
                disabled={!hasTemplate}
                onCheckedChange={(checked) => setUserToggledTemplate(Boolean(checked))}
                className="mt-0.5"
              />
              <div className="grid gap-1 leading-none">
                <Label
                  htmlFor={checkboxId}
                  className={`text-xs font-medium cursor-pointer ${
                    !hasTemplate ? 'text-muted-foreground' : ''
                  }`}
                >
                  Insert starter template boilerplate
                </Label>
                {hasTemplate ? (
                  <p className="text-[0.6875rem] text-muted-foreground">
                    {activeTemplate?.description}
                  </p>
                ) : (
                  <p className="text-[0.6875rem] text-muted-foreground">
                    {selectedTemplateMode === 'none'
                      ? 'Empty file selected'
                      : 'No starter template found for this extension'}
                  </p>
                )}
              </div>
            </div>

            {/* Template Code Preview (if template available & enabled) */}
            {hasTemplate && useTemplate && activeTemplate && (
              <div className="rounded-md border bg-muted/40 p-2 text-[0.6875rem] font-mono space-y-1 min-w-0 overflow-hidden">
                <div className="text-[0.625rem] text-muted-foreground font-sans font-semibold uppercase tracking-wider">
                  Boilerplate Preview ({activeTemplate.displayName})
                </div>
                <pre
                  className="max-h-24 overflow-auto whitespace-pre-wrap break-all text-muted-foreground leading-relaxed select-none"
                  data-testid="new-file-preview"
                >
                  {activeTemplate.content.split('\n').slice(0, 10).join('\n')}
                  {activeTemplate.content.split('\n').length > 10 ? '\n...' : ''}
                </pre>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={Boolean(validationError)}
              data-testid="new-file-create-btn"
            >
              Create File
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
