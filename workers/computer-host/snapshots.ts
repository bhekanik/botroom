import { fail } from './errors.ts';
import { CONTAINER_ID, TOKEN } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { ListSnapshotsArgs, PodmanImage, SnapshotArgs, SnapshotImage } from './records.ts';

const SNAPSHOT_REPOSITORY = 'localhost/botroom-snapshot';

export async function images(
  host: ComputerHost,
  filter: string,
  deadline: number,
): Promise<SnapshotImage[]> {
  const ids = (
    await host.podman(['images', '--quiet', '--no-trunc', '--filter', filter], { deadline })
  )
    .split('\n')
    .map((line) => line.trim().replace(/^sha256:/, ''))
    .filter(Boolean);
  if (ids.some((id) => !CONTAINER_ID.test(id))) throw fail('podman_invalid_output');
  if (!ids.length) return [];
  const value = host.json(
    await host.podman(['image', 'inspect', ...new Set(ids)], { deadline }),
  ) as PodmanImage[];
  if (!Array.isArray(value)) throw fail('podman_invalid_output');
  return value.map((image) => ({
    id: String(image.Id).replace(/^sha256:/, ''),
    labels: image.Labels ?? image.Config?.Labels ?? {},
  }));
}
export async function snapshotImage(
  host: ComputerHost,
  id: string,
  workspace: string,
  deadline: number,
): Promise<string> {
  const result = await host.run(['image', 'inspect', id], { deadline });
  if (result.code !== 0) throw fail('checkpoint_not_found', true);
  const [image] = host.json(result.stdout.toString('utf8')) as PodmanImage[];
  const labels = image?.Labels ?? image?.Config?.Labels ?? {};
  if (
    String(image?.Id).replace(/^sha256:/, '') !== id ||
    labels.botroomWorkspace !== workspace ||
    !labels.botroomSnapshotName
  )
    throw fail('checkpoint_not_found', true);
  return id;
}
export async function snapshot(
  host: ComputerHost,
  args: SnapshotArgs,
  workspace: string,
  deadline: number,
) {
  if (typeof args.name !== 'string' || !TOKEN.test(args.name) || !args.name.startsWith('botroom-'))
    throw fail('invalid_snapshot_name', true);
  const container = await host.owned(args.id, workspace, deadline);
  if (!container) throw fail('computer_not_found', true);
  const found = (await host.images(`label=botroomSnapshotName=${args.name}`, deadline)).filter(
    (image) =>
      image.labels.botroomWorkspace === workspace && image.labels.botroomSnapshotName === args.name,
  );
  if (found.length > 1) throw fail('ambiguous_snapshot');
  if (found.length === 1) return { id: found[0]!.id, name: args.name };
  const id = (
    await host.podman(
      [
        'commit',
        '--quiet',
        `--change=LABEL botroomWorkspace=${workspace}`,
        `--change=LABEL botroomSnapshotName=${args.name}`,
        `--change=LABEL botroomSnapshotSource=${args.id}`,
        args.id as string,
        `${SNAPSHOT_REPOSITORY}:${args.name}`,
      ],
      { deadline },
    )
  )
    .trim()
    .replace(/^sha256:/, '');
  if (!CONTAINER_ID.test(id)) throw fail('podman_invalid_output');
  return { id, name: args.name };
}
export async function listSnapshots(
  host: ComputerHost,
  args: ListSnapshotsArgs,
  workspace: string,
  deadline: number,
) {
  if (typeof args.name !== 'string' || !TOKEN.test(args.name))
    throw fail('invalid_snapshot_name', true);
  if (typeof args.sourceId !== 'string' || !CONTAINER_ID.test(args.sourceId))
    throw fail('invalid_computer_id', true);
  return (await host.images(`label=botroomSnapshotName=${args.name}`, deadline))
    .filter(
      (image) =>
        image.labels.botroomWorkspace === workspace &&
        image.labels.botroomSnapshotName === args.name &&
        image.labels.botroomSnapshotSource === args.sourceId,
    )
    .map((image) => ({ id: image.id, name: args.name }));
}
