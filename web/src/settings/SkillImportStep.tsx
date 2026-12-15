import { useRef, useState } from 'react';
import { cn } from '@/lib';
import {
  parseSkillFiles,
  byteLength,
  readPicked,
  uploadSkillZip,
  zipFolder,
  type SkillFileBody,
  type ImportPreview,
  type ParsedSkill,
} from '@/data';
import { Group, Help, InlineError, Row, fieldClass, primaryButton, quietButton } from '@/forms';
import { useAction } from '@/forms';

export const textareaClass = fieldClass + ' h-auto py-2 leading-6';

type Skipped = { path: string; reason: string }[];

export function ImportStep({
  onRead,
  onImported,
}: {
  onRead: (parsed: ParsedSkill, skipped: Skipped) => void;
  onImported: (preview: ImportPreview, skipped: Skipped) => void;
}) {
  const [files, setFiles] = useState<SkillFileBody[]>([]);
  const skipped = useRef<Skipped>([]);
  const [pasted, setPasted] = useState('');
  const action = useAction();
  const pick = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null),
    zip = useRef<HTMLInputElement>(null);
  const take = async (list: FileList | null) => {
    if (!list?.length) return;
    const picked = await readPicked(list);
    setFiles(picked.files);
    skipped.current = picked.skipped;
    setPasted('');
    if (pick.current) pick.current.value = '';
  };
  const upload = (make: () => Promise<{ zip: Blob; skipped: Skipped }>) =>
    action.run('read', async () => {
      try {
        const { zip: blob, skipped: left } = await make();
        onImported(await uploadSkillZip(blob), left);
      } finally {
        for (const ref of [zip, folder]) if (ref.current) ref.current.value = '';
      }
    });
  const takeZip = (list: FileList | null) => {
    const file = list?.[0];
    if (file)
      void upload(async () => ({
        zip: new Blob([file], { type: 'application/zip' }),
        skipped: [],
      }));
  };
  const takeFolder = (list: FileList | null) => {
    if (list?.length) {
      const all = Array.from(list);
      void upload(() => zipFolder(all));
    }
  };
  const send: SkillFileBody[] = pasted.trim() ? [{ path: 'SKILL.md', text: pasted }] : files;
  const read = () =>
    action.run('read', async () => {
      const dropped = skipped.current;
      const parsed = await parseSkillFiles({ files: send });
      onRead(parsed, [...dropped, ...parsed.skipped]);
    });
  return (
    <div className="flex flex-col gap-5">
      <Help>
        Bring a skill you already use in Claude or Codex: a zip of it, its folder, or just its
        SKILL.md. Every file comes with it, up to 500 files and 25 MB. Bots read references when
        they need them; scripts are stored and never run.
      </Help>
      <div className="flex flex-wrap gap-2">
        <input
          ref={zip}
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a skill zip"
          onChange={(e) => takeZip(e.target.files)}
        />
        <input
          ref={folder}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a skill folder"
          onChange={(e) => takeFolder(e.target.files)}
          {...{ webkitdirectory: '' }}
        />
        <input
          ref={pick}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose skill files"
          onChange={(e) => void take(e.target.files)}
        />
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={() => zip.current?.click()}
        >
          Choose a zip…
        </button>
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={() => folder.current?.click()}
        >
          Choose a folder…
        </button>
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={() => pick.current?.click()}
        >
          Choose SKILL.md…
        </button>
      </div>
      {action.pending === 'read' && !send.length && <Help>Reading the skill…</Help>}
      {files.length > 0 && !pasted.trim() && (
        <Group title="Ready to read">
          {files.map((f) => (
            <Row
              key={f.path}
              label={<span className="font-mono text-sm">{f.path}</span>}
              help={`${byteLength(f.text).toLocaleString()} bytes`}
            />
          ))}
        </Group>
      )}
      <div className="flex flex-col gap-2">
        <label htmlFor="skill-paste" className="px-1 text-sm font-medium text-muted-foreground">
          Or paste a SKILL.md
        </label>
        <textarea
          id="skill-paste"
          rows={8}
          className={cn(textareaClass, 'font-mono text-sm')}
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder={'---\nname: release-notes\ndescription: Use when…\n---\n\nInstructions…'}
          spellCheck={false}
        />
      </div>
      <InlineError message={action.error} />
      <div className="flex justify-end">
        <button
          type="button"
          className={primaryButton}
          disabled={!!action.pending || !send.length}
          onClick={() => void read()}
        >
          Read skill
        </button>
      </div>
    </div>
  );
}
