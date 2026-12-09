import { isRecord, isString } from '../../shared/guards.ts';
import { parseRepoFullName, repoFullName } from '../../shared/repo.ts';
import type { Actor, RepoRef } from '../../shared/types.ts';

export const UPDATES_LIMITS = [5, 10, 20, 50] as const;

export type UpdatesLimit = (typeof UPDATES_LIMITS)[number];

export const DEFAULT_UPDATES_LIMIT: UpdatesLimit = 10;

export const MAX_REPOS = 30;

export const DEPENDENCY_BOTS = ['dependabot', 'renovate'] as const;

export type DependencyBot = (typeof DEPENDENCY_BOTS)[number];

export const BOT_NAMES: Readonly<Record<DependencyBot, string>> = {
  dependabot: 'Dependabot',
  renovate: 'Renovate',
};

/** GraphQL names a GitHub App's bot account like the app, REST adds a "[bot]" suffix. */
export function botOf(author: Actor | null): DependencyBot | null {
  const login = author?.login.toLowerCase().replace(/\[bot\]$/, '');
  return DEPENDENCY_BOTS.find((bot) => bot === login) ?? null;
}

export const DEFAULT_TITLE = 'Dependency updates';

export interface DependencyUpdatesConfig {
  readonly repos: readonly RepoRef[];
  /** Never empty, in the order of {@link DEPENDENCY_BOTS}. */
  readonly bots: readonly DependencyBot[];
  /** Custom widget title, null derives it from the repositories. */
  readonly title: string | null;
  readonly limit: UpdatesLimit;
  readonly groupByRepo: boolean;
}

export function defaultDependencyUpdatesConfig(): DependencyUpdatesConfig {
  return {
    repos: [],
    bots: [...DEPENDENCY_BOTS],
    title: null,
    limit: DEFAULT_UPDATES_LIMIT,
    groupByRepo: false,
  };
}

export function isUpdatesLimit(value: unknown): value is UpdatesLimit {
  return UPDATES_LIMITS.some((limit) => limit === value);
}

/** Case-insensitive, as GitHub owner and repository names are. */
export function repoKey(repo: RepoRef): string {
  return repoFullName(repo).toLowerCase();
}

export function sameRepo(a: RepoRef, b: RepoRef): boolean {
  return repoKey(a) === repoKey(b);
}

function parseRepo(value: unknown): RepoRef | null {
  if (isString(value)) {
    return parseRepoFullName(value);
  }
  if (isRecord(value) && isString(value['owner']) && isString(value['name'])) {
    return parseRepoFullName(`${value['owner']}/${value['name']}`);
  }
  return null;
}

/** Keeps the first spelling of each repository and at most {@link MAX_REPOS} of them. */
export function parseRepos(value: unknown): RepoRef[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const repos: RepoRef[] = [];
  for (const entry of value as readonly unknown[]) {
    const repo = parseRepo(entry);
    if (repo === null || seen.has(repoKey(repo))) {
      continue;
    }
    seen.add(repoKey(repo));
    repos.push(repo);
    if (repos.length === MAX_REPOS) {
      break;
    }
  }
  return repos;
}

/**
 * Falls back to all bots when none is left, e.g. for configs from before Renovate was
 * supported.
 */
export function parseBots(value: unknown): DependencyBot[] {
  const entries: readonly unknown[] = Array.isArray(value) ? value : [];
  const bots = DEPENDENCY_BOTS.filter((bot) => entries.includes(bot));
  return bots.length > 0 ? bots : [...DEPENDENCY_BOTS];
}

export function normalizeTitle(value: unknown): string | null {
  if (!isString(value)) {
    return null;
  }
  const title = value.trim();
  return title === '' ? null : title;
}

export function parseDependencyUpdatesConfig(raw: unknown): DependencyUpdatesConfig {
  const defaults = defaultDependencyUpdatesConfig();
  if (!isRecord(raw)) {
    return defaults;
  }
  const { limit, groupByRepo } = raw;
  return {
    repos: parseRepos(raw['repos']),
    bots: parseBots(raw['bots']),
    title: normalizeTitle(raw['title']),
    limit: isUpdatesLimit(limit) ? limit : defaults.limit,
    groupByRepo: typeof groupByRepo === 'boolean' ? groupByRepo : defaults.groupByRepo,
  };
}

function titlePrefix(bots: readonly DependencyBot[]): string {
  const [only, ...others] = bots;
  return only !== undefined && others.length === 0 ? BOT_NAMES[only] : DEFAULT_TITLE;
}

export function generatedTitle(repos: readonly RepoRef[], bots: readonly DependencyBot[]): string {
  const prefix = titlePrefix(bots);
  const [first] = repos;
  if (first === undefined) {
    return prefix;
  }
  return repos.length === 1
    ? `${prefix}: ${repoFullName(first)}`
    : `${prefix}: ${repos.length} repositories`;
}

export function dependencyUpdatesTitle(config: DependencyUpdatesConfig): string {
  return config.title ?? generatedTitle(config.repos, config.bots);
}
