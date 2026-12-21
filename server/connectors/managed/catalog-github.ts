import { z } from 'zod';
import {
  Account,
  Branch,
  GitHubName,
  KIB,
  defined,
  line,
  plain,
  read,
  shared,
  write,
  writeShared,
  type ReadTool,
  type WriteTool,
} from './catalog-shared.ts';

const RunId = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const CommitSha = z
  .string()
  .regex(/^[0-9a-fA-F]{7,40}$/)
  .describe('A commit SHA.');
const GitHubRef = z
  .string()
  .regex(/^(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/)
  .describe('A commit SHA, branch name, or tag name.');
const WorkflowRunStatus = z.enum([
  'completed',
  'action_required',
  'cancelled',
  'failure',
  'neutral',
  'skipped',
  'stale',
  'success',
  'timed_out',
  'in_progress',
  'queued',
  'requested',
  'waiting',
  'pending',
]);

export const GITHUB_READS: readonly ReadTool[] = Object.freeze([
  read({
    name: 'github_pull_request',
    app: 'github',
    slug: 'GITHUB_GET_A_PULL_REQUEST',
    words: 'read a pull request through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `Read one pull request in a named repository through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      number: z.number().int().min(1).max(1e9),
      account: Account,
    }),
    args: (v) => ({ owner: v.owner, repo: v.repo, pull_number: v.number }),
  }),
  read({
    name: 'github_list_pull_requests',
    app: 'github',
    slug: 'GITHUB_LIST_PULL_REQUESTS',
    words: 'list pull requests through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List pull requests in a named repository through a connected GitHub account. Use per_page (default 15, max 30) and page to avoid truncation on busy repos. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      state: z.enum(['open', 'closed', 'all']).optional(),
      per_page: z.number().int().min(1).max(30).optional(),
      page: z.number().int().min(1).max(100).optional(),
      account: Account,
    }),
    args: (v) => ({
      owner: v.owner,
      repo: v.repo,
      state: v.state ?? 'open',
      per_page: v.per_page ?? 15,
      ...(v.page ? { page: v.page } : {}),
    }),
  }),
  read({
    name: 'github_pr_files',
    app: 'github',
    slug: 'GITHUB_LIST_PULL_REQUESTS_FILES',
    words: 'list changed files in a pull request through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List files changed in a pull request through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      number: z.number().int().min(1).max(1e9),
      account: Account,
    }),
    args: (v) => ({ owner: v.owner, repo: v.repo, pull_number: v.number, per_page: 50 }),
  }),
  read({
    name: 'github_issues',
    app: 'github',
    slug: 'GITHUB_LIST_REPOSITORY_ISSUES',
    words: 'list issues through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List up to 30 issues in a named repository through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      state: z.enum(['open', 'closed', 'all']).optional(),
      account: Account,
    }),
    args: (v) => ({ owner: v.owner, repo: v.repo, state: v.state ?? 'open', per_page: 30 }),
  }),
  read({
    name: 'github_list_repos',
    app: 'github',
    slug: 'GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER',
    words: 'list repositories through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List up to 30 recently updated repositories for the connected GitHub account. ${shared}`,
    input: z.strictObject({
      sort: z.enum(['created', 'updated', 'pushed', 'full_name']).optional(),
      account: Account,
    }),
    args: (v) => ({ sort: v.sort ?? 'updated', per_page: 30 }),
  }),
  read({
    name: 'github_search_code',
    app: 'github',
    slug: 'GITHUB_SEARCH_CODE',
    words: 'search code through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `Search code across repositories visible to a connected GitHub account. ${shared}`,
    input: z.strictObject({
      query: line(256).describe('GitHub code search query, such as foo repo:owner/name.'),
      account: Account,
    }),
    args: (v) => ({ q: v.query, per_page: 20 }),
  }),
  read({
    name: 'github_file_content',
    app: 'github',
    slug: 'GITHUB_GET_REPOSITORY_CONTENT',
    words: 'read a repository file through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `Read a file or directory listing at a path in a GitHub repository. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      path: z.string().trim().max(500),
      ref: Branch.optional(),
      account: Account,
    }),
    args: (v) => defined({ owner: v.owner, repo: v.repo, path: v.path, ref: v.ref }),
  }),
  read({
    name: 'github_workflow_runs',
    app: 'github',
    slug: 'GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY',
    words: 'list GitHub Actions workflow runs through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List GitHub Actions workflow runs for a named repository through a connected GitHub account. Filter by branch, status, event, or head_sha, and use per_page (default 15, max 30) and page to avoid truncation. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      branch: Branch.optional(),
      status: WorkflowRunStatus.optional(),
      event: line(64).optional(),
      head_sha: CommitSha.optional(),
      per_page: z.number().int().min(1).max(30).optional(),
      page: z.number().int().min(1).max(100).optional(),
      account: Account,
    }),
    args: (v) =>
      defined({
        owner: v.owner,
        repo: v.repo,
        branch: v.branch,
        status: v.status,
        event: v.event,
        head_sha: v.head_sha,
        per_page: v.per_page ?? 15,
        page: v.page,
      }),
  }),
  read({
    name: 'github_workflow_run',
    app: 'github',
    slug: 'GITHUB_GET_A_WORKFLOW_RUN',
    words: 'read a GitHub Actions workflow run through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `Read one GitHub Actions workflow run by run_id in a named repository through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      run_id: RunId,
      account: Account,
    }),
    args: (v) => ({ owner: v.owner, repo: v.repo, run_id: v.run_id }),
  }),
  read({
    name: 'github_workflow_jobs',
    app: 'github',
    slug: 'GITHUB_LIST_JOBS_FOR_A_WORKFLOW_RUN',
    words: 'list jobs for a GitHub Actions workflow run through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List jobs and step statuses for a GitHub Actions workflow run through a connected GitHub account. Use per_page (default 30, max 50) and page to avoid truncation. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      run_id: RunId,
      filter: z.enum(['latest', 'all']).optional(),
      per_page: z.number().int().min(1).max(50).optional(),
      page: z.number().int().min(1).max(100).optional(),
      account: Account,
    }),
    args: (v) =>
      defined({
        owner: v.owner,
        repo: v.repo,
        run_id: v.run_id,
        filter: v.filter,
        per_page: v.per_page ?? 30,
        page: v.page,
      }),
  }),
  read({
    name: 'github_check_runs',
    app: 'github',
    slug: 'GITHUB_LIST_CHECK_RUNS_FOR_A_REF',
    words: 'list GitHub check runs for a commit or branch through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `List GitHub check runs for a commit SHA, branch, or tag in a named repository through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      ref: GitHubRef,
      check_name: line(120).optional(),
      status: z.enum(['queued', 'in_progress', 'completed']).optional(),
      filter: z.enum(['latest', 'all']).optional(),
      per_page: z.number().int().min(1).max(50).optional(),
      page: z.number().int().min(1).max(100).optional(),
      account: Account,
    }),
    args: (v) =>
      defined({
        owner: v.owner,
        repo: v.repo,
        ref: v.ref,
        check_name: v.check_name,
        status: v.status,
        filter: v.filter,
        per_page: v.per_page ?? 30,
        page: v.page,
      }),
  }),
  read({
    name: 'github_commit',
    app: 'github',
    slug: 'GITHUB_GET_A_COMMIT',
    words: 'read a GitHub commit and its changed files through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `Read one commit's metadata, changed files, and patches in a named repository through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      ref: GitHubRef,
      account: Account,
    }),
    args: (v) => ({ owner: v.owner, repo: v.repo, ref: v.ref }),
  }),
  read({
    name: 'github_commit_status',
    app: 'github',
    slug: 'GITHUB_GET_THE_COMBINED_STATUS_FOR_A_SPECIFIC_REFERENCE',
    words: 'read the combined GitHub commit status through your connected GitHub',
    source: { kind: 'code', name: 'GitHub' },
    description: `Read the combined commit status for a commit SHA, branch, or tag in a named repository through a connected GitHub account. ${shared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      ref: GitHubRef,
      per_page: z.number().int().min(1).max(50).optional(),
      page: z.number().int().min(1).max(100).optional(),
      account: Account,
    }),
    args: (v) =>
      defined({
        owner: v.owner,
        repo: v.repo,
        ref: v.ref,
        per_page: v.per_page ?? 30,
        page: v.page,
      }),
  }),
]);

export const GITHUB_WRITES: readonly WriteTool[] = Object.freeze([
  write({
    name: 'github_create_issue',
    app: 'github',
    slug: 'GITHUB_CREATE_AN_ISSUE',
    words: 'open an issue through your connected GitHub',
    description: `Open one issue in a named repository through a connected GitHub account, with a title and a body of at most 32 KiB. No labels or assignees. ${writeShared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      title: line(256),
      body: plain(32 * KIB).optional(),
      account: Account,
    }),
    change: (v) => defined({ repository: `${v.owner}/${v.repo}`, title: v.title, body: v.body }),
    args: (c) => {
      const [owner, repo] = String(c.repository).split('/');
      return defined({ owner, repo, title: c.title, body: c.body });
    },
    title: (c) => `Open an issue in ${c.repository}`,
    reason: () => 'Everyone who can see this repository can read the issue.',
  }),
  write({
    name: 'github_issue_comment',
    app: 'github',
    slug: 'GITHUB_CREATE_AN_ISSUE_COMMENT',
    words: 'comment on an issue or pull request through your connected GitHub',
    description: `Post one comment on an issue or pull request in a named GitHub repository. ${writeShared}`,
    input: z.strictObject({
      owner: GitHubName,
      repo: GitHubName,
      number: z.number().int().min(1).max(1e9),
      body: plain(32 * KIB),
      account: Account,
    }),
    change: (v) => ({ repository: `${v.owner}/${v.repo}`, number: v.number, body: v.body }),
    args: (c) => {
      const [owner, repo] = String(c.repository).split('/');
      return { owner, repo, issue_number: c.number, body: c.body };
    },
    title: (c) => `Comment on ${c.repository}#${c.number}`,
    reason: () => 'Everyone who can see this repository can read the comment.',
  }),
  write({
    name: 'github_create_pull_request',
    app: 'github',
    slug: 'GITHUB_CREATE_A_PULL_REQUEST',
    words: 'open a pull request through your connected GitHub',
    description: `Open one pull request in a named repository through a connected GitHub account, from an existing head branch into an existing base branch of the same repository. It pushes and merges nothing. The body is at most 32 KiB. ${writeShared}`,
    input: z
      .strictObject({
        owner: GitHubName,
        repo: GitHubName,
        head: Branch,
        base: Branch,
        title: line(256),
        body: plain(32 * KIB).optional(),
        draft: z.boolean().optional(),
        account: Account,
      })
      .refine((v) => v.head !== v.base, 'head and base must differ.'),
    change: (v) =>
      defined({
        repository: `${v.owner}/${v.repo}`,
        head: v.head,
        base: v.base,
        title: v.title,
        body: v.body,
        draft: v.draft,
      }),
    args: (c) => {
      const [owner, repo] = String(c.repository).split('/');
      return defined({
        owner,
        repo,
        head: c.head,
        base: c.base,
        title: c.title,
        body: c.body,
        draft: c.draft,
      });
    },
    title: (c) => `Open a pull request in ${c.repository}`,
    reason: () =>
      'Everyone who can see this repository can read the pull request. Nothing is pushed or merged.',
  }),
]);
