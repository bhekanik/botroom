import { useEffect, useId, useRef, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, Maximize2 } from 'lucide-react';
import { type EntryId } from '@/transcript';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMessageActions } from './use-message-actions';
import { sanitizeMermaidSvg } from './mermaid-svg';
import { CopySourceButton } from './CopySourceButton';
import { SaveCodeButton } from './SaveCodeButton';
import { Button } from '@/components/ui/button';

type MermaidModule = typeof import('beautiful-mermaid');

let mermaidPromise: Promise<MermaidModule> | null = null;
function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) mermaidPromise = import('beautiful-mermaid');
  return mermaidPromise;
}

function exportPalette() {
  const dark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return dark
    ? {
        bg: '#151515',
        fg: '#F2F2F2',
        line: '#989898',
        accent: '#BDBDBD',
        surface: '#222222',
        border: '#282828',
        muted: '#A1A1A1',
      }
    : {
        bg: '#FFFFFF',
        fg: '#0F0F0F',
        line: '#676767',
        accent: '#161616',
        surface: '#FAFAFA',
        border: '#E3E3E3',
        muted: '#5D5D5D',
      };
}

function useMermaidPreview(code: string, idPrefix: string, modalPrefix: string, live: boolean) {
  const [svg, setSvg] = useState<string | null>(null);
  const [modalSvg, setModalSvg] = useState<string | null>(null);
  useEffect(() => {
    const trimmed = code.trim();
    if (!trimmed) {
      setSvg(null);
      setModalSvg(null);
      return;
    }
    let cancelled = false;
    const run = () => {
      void loadMermaid().then((mod) => {
        if (cancelled) return;
        try {
          const raw = mod.renderMermaidSVG(trimmed);
          setSvg(sanitizeMermaidSvg(raw, idPrefix));
          setModalSvg(sanitizeMermaidSvg(raw, modalPrefix));
        } catch {
          if (!live) {
            setSvg(null);
            setModalSvg(null);
          }
        }
      });
    };
    if (live) {
      const timer = setTimeout(run, 150);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    run();
    return () => {
      cancelled = true;
    };
  }, [code, idPrefix, modalPrefix, live]);

  return { svg, modalSvg };
}

export function MermaidBlock({
  code,
  entryId,
  actions,
  live,
}: {
  code: string;
  entryId: EntryId | null;
  actions: boolean;
  live: boolean;
}) {
  const api = useMessageActions();
  const rawId = useId();
  const idPrefix = `mmd-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const modalPrefix = `${idPrefix}-fs`;
  const { svg, modalSvg } = useMermaidPreview(code, idPrefix, modalPrefix, live);
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(
    () => () => {
      clearTimeout(copyTimer.current);
    },
    [],
  );

  const copy = () => {
    void api.copy(code, 'Diagram source copied').then((ok) => {
      if (!ok) return;
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    });
  };

  const downloadSvg = () => {
    void loadMermaid().then((mod) => {
      try {
        const raw = mod
          .renderMermaidSVG(code.trim(), exportPalette())
          .replace(/@import\s+url\([^)]*\);?\s*/g, '');
        const blob = new Blob([raw], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'diagram.svg';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {}
    });
  };

  const showingDiagram = Boolean(svg) && !showSource;

  return (
    <div className="code-block mermaid-block">
      <DiagramToolbar
        hasDiagram={svg !== null}
        showSource={showSource}
        onToggleSource={() => setShowSource((prev) => !prev)}
        onExpand={() => setExpanded(true)}
        downloadSvg={downloadSvg}
        actions={actions}
        copied={copied}
        copy={copy}
        code={code}
        entryId={entryId}
        canWrite={api.canWrite}
      />
      {showingDiagram && svg ? (
        <div className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <pre className="code-block-pre">
          <code className="language-mermaid">{code}</code>
        </pre>
      )}
      {expanded && modalSvg && (
        <Dialog open onOpenChange={setExpanded}>
          <DialogContent className="sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle>Diagram</DialogTitle>
            </DialogHeader>
            <div
              className="mermaid-diagram mermaid-diagram-expanded"
              dangerouslySetInnerHTML={{ __html: modalSvg }}
            />
            <div className="flex justify-end gap-2">
              <Button onClick={copy} variant="outline">
                {copied ? (
                  <Check aria-hidden className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <Copy aria-hidden className="size-3.5" strokeWidth={1.75} />
                )}
                {copied ? 'Copied' : 'Copy source'}
              </Button>
              <Button onClick={downloadSvg} variant="outline">
                <Download aria-hidden className="size-3.5" strokeWidth={1.75} />
                Download SVG
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function DiagramToolbar({
  hasDiagram,
  showSource,
  onToggleSource,
  onExpand,
  downloadSvg,
  actions,
  copied,
  copy,
  code,
  entryId,
  canWrite,
}: {
  hasDiagram: boolean;
  showSource: boolean;
  onToggleSource: () => void;
  onExpand: () => void;
  downloadSvg: () => void;
  actions: boolean;
  copied: boolean;
  copy: () => void;
  code: string;
  entryId: EntryId | null;
  canWrite: boolean;
}) {
  const canSave = actions && entryId !== null && canWrite;
  return (
    <div className="code-block-header">
      <span className="code-block-lang">mermaid</span>
      <div role="group" aria-label="Diagram actions" className="flex items-center gap-0.5">
        {hasDiagram && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={showSource ? 'Show diagram' : 'Show Mermaid source'}
                  aria-pressed={showSource}
                  onClick={onToggleSource}
                  variant="ghost"
                  size="icon-sm"
                  className="aria-busy:opacity-60"
                >
                  {showSource ? (
                    <Eye aria-hidden className="size-3.5" strokeWidth={1.75} />
                  ) : (
                    <Code2 aria-hidden className="size-3.5" strokeWidth={1.75} />
                  )}
                </Button>
              }
            />
            <TooltipContent>{showSource ? 'Show diagram' : 'View source'}</TooltipContent>
          </Tooltip>
        )}
        {hasDiagram && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label="Expand diagram"
                  onClick={onExpand}
                  variant="ghost"
                  size="icon-sm"
                  className="aria-busy:opacity-60"
                >
                  <Maximize2 aria-hidden className="size-3.5" strokeWidth={1.75} />
                </Button>
              }
            />
            <TooltipContent>Expand diagram</TooltipContent>
          </Tooltip>
        )}
        {hasDiagram && actions && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label="Download SVG"
                  onClick={downloadSvg}
                  variant="ghost"
                  size="icon-sm"
                  className="aria-busy:opacity-60"
                >
                  <Download aria-hidden className="size-3.5" strokeWidth={1.75} />
                </Button>
              }
            />
            <TooltipContent>Download SVG</TooltipContent>
          </Tooltip>
        )}
        {actions && (
          <CopySourceButton
            copied={copied}
            onCopy={copy}
            label="Copy diagram source"
            copiedLabel="Diagram source copied"
            tooltip="Copy source"
          />
        )}
        {canSave && (
          <SaveCodeButton
            code={code}
            language="mermaid"
            entryId={entryId}
            label="Save diagram to Library"
          />
        )}
      </div>
    </div>
  );
}
