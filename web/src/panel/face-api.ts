import { undoPreference, setFace, type Bot, type WorkspaceState } from '@/data';
import { FaceSchema, seededFaces, type FaceSpec } from '@/faces';

export function faceApiSupported(state: Pick<WorkspaceState, 'bots'>): boolean {
  const first = state.bots[0];
  return !!first && Object.hasOwn(first, 'faceCustom');
}

export function storedFace(bot: Bot): FaceSpec | null {
  const parsed = FaceSchema.safeParse(bot.face);
  return parsed.success ? parsed.data : null;
}

export function isCustomFace(bot: Bot): boolean {
  return bot.faceCustom === true;
}

export function resolvedFaces(bots: readonly Bot[]): Map<string, FaceSpec> {
  const faces = seededFaces(bots.map((b) => b.id));
  for (const bot of bots) {
    const face = storedFace(bot);
    if (face) faces.set(bot.id, face);
  }
  return faces;
}

export function facesKey(bots: readonly Bot[]): string {
  return JSON.stringify(bots.map((b) => [b.id, b.face ?? null]));
}

export type SavedFace = {
  face: FaceSpec | null;
  faceCustom: boolean;
  auditId: number | null;
  revision: number | null;
};

const id = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;

export async function saveFace(botId: string, face: FaceSpec | null): Promise<SavedFace> {
  const result = await setFace(botId, face);
  const parsed = FaceSchema.safeParse(result?.face);
  return {
    face: parsed.success ? parsed.data : null,
    faceCustom: result?.faceCustom === true,
    auditId: id(result?.auditId),
    revision: id(result?.revision),
  };
}

export async function undoFace(
  botId: string,
  saved: SavedFace,
  previous: FaceSpec | null,
): Promise<void> {
  if (saved.auditId !== null)
    await undoPreference({
      botId,
      id: saved.auditId,
      expectedRevision: saved.revision ?? saved.auditId,
    });
  else await saveFace(botId, previous);
}
