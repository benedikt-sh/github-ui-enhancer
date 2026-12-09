import type { DataResult, WidgetData } from '../../shared/data.ts';
import { toApiErrorInfo } from '../../shared/errors.ts';
import type { ApiErrorInfo } from '../../shared/errors.ts';
import { repoFullName } from '../../shared/repo.ts';
import type { PullRequestItem, RepoRef } from '../../shared/types.ts';
import type { DependencyBot } from './dependency-updates-config.ts';

/**
 * GitHub search sorts by relevance by default. Each chunk returns only `limit` items, so they
 * have to be the newest ones for the merged list to be the newest overall.
 */
export const BASE_QUERY = 'is:open archived:false sort:updated-desc';

/** Accounts of the GitHub Apps that open the pull requests. */
export const BOT_AUTHORS: Readonly<Record<DependencyBot, string>> = {
  dependabot: 'app/dependabot',
  renovate: 'app/renovate',
};

/** GitHub rejects search queries longer than this. */
export const MAX_QUERY_LENGTH = 256;

/** Prepended by the data layer. It adds no org scope, as the query names its repositories. */
export const DATA_LAYER_PREFIX = 'is:pr ';

/**
 * The search the data layer uses ORs repeated `repo:` qualifiers, so one query covers a whole
 * chunk of repositories.
 */
export function dependencyUpdatesQuery(
  bots: readonly DependencyBot[],
  repos: readonly RepoRef[],
): string {
  return [
    BASE_QUERY,
    ...bots.map((bot) => `author:${BOT_AUTHORS[bot]}`),
    ...repos.map((repo) => `repo:${repoFullName(repo)}`),
  ].join(' ');
}

/** Length of the query as GitHub receives it. */
export function sentQueryLength(
  bots: readonly DependencyBot[],
  repos: readonly RepoRef[],
): number {
  return DATA_LAYER_PREFIX.length + dependencyUpdatesQuery(bots, repos).length;
}

/**
 * Splits the repos greedily, in order, into chunks whose query stays below
 * {@link MAX_QUERY_LENGTH}. A repo that does not fit even alone still gets its own chunk.
 */
export function chunkRepos(
  bots: readonly DependencyBot[],
  repos: readonly RepoRef[],
  maxLength = MAX_QUERY_LENGTH,
): RepoRef[][] {
  const chunks: RepoRef[][] = [];
  let current: RepoRef[] = [];
  for (const repo of repos) {
    const candidate = [...current, repo];
    if (current.length > 0 && sentQueryLength(bots, candidate) >= maxLength) {
      chunks.push(current);
      current = [repo];
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * One query per bot and chunk of repositories. Repeated `author:` qualifiers are ORed by the
 * search the data layer uses today, but the newer search syntax requires all of them to match,
 * which would silently find nothing. One bot per query works with both.
 */
export function searchQueries(
  bots: readonly DependencyBot[],
  repos: readonly RepoRef[],
): string[] {
  return bots.flatMap((bot) =>
    chunkRepos([bot], repos).map((chunk) => dependencyUpdatesQuery([bot], chunk)),
  );
}

/**
 * Links to the global search, which ORs repeated qualifiers like the API (checked signed out).
 * The pull request dashboard uses the newer search syntax, where repeated qualifiers must all
 * match.
 */
export function dependencyUpdatesSearchUrl(
  bots: readonly DependencyBot[],
  repos: readonly RepoRef[],
): string {
  const query = `${DATA_LAYER_PREFIX}${dependencyUpdatesQuery(bots, repos)}`;
  return `https://github.com/search?type=pullrequests&q=${encodeURIComponent(query)}`;
}

export interface DependencyUpdatesSearchOptions {
  readonly limit: number;
  readonly forceRefresh: boolean;
  /** Fetch time reported when there is nothing to fetch. */
  readonly now: () => Date;
}

function newestFirst(a: PullRequestItem, b: PullRequestItem): number {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
}

function merge(
  results: readonly DataResult<PullRequestItem[]>[],
  errors: readonly ApiErrorInfo[],
  limit: number,
): DataResult<PullRequestItem[]> {
  const byId = new Map<string, PullRequestItem>();
  for (const item of results.flatMap((result) => result.data)) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  // The merged data is as old as its oldest part.
  const fetchedAt = results
    .map((result) => result.fetchedAt)
    .reduce((oldest, value) => (Date.parse(value) < Date.parse(oldest) ? value : oldest));
  return {
    data: [...byId.values()].sort(newestFirst).slice(0, limit),
    errors: [...results.flatMap((result) => result.errors), ...errors],
    fetchedAt,
    stale: results.some((result) => result.stale),
  };
}

/**
 * Sends all searches at once, so the data layer can batch them into one request per token.
 * Rejects only when every search was rejected, otherwise failed searches become errors.
 */
export async function searchDependencyUpdates(
  data: WidgetData,
  bots: readonly DependencyBot[],
  repos: readonly RepoRef[],
  options: DependencyUpdatesSearchOptions,
): Promise<DataResult<PullRequestItem[]>> {
  const queries = searchQueries(bots, repos);
  if (queries.length === 0) {
    return { data: [], errors: [], fetchedAt: options.now().toISOString(), stale: false };
  }
  const requestOptions = { limit: options.limit, forceRefresh: options.forceRefresh };
  const settled = await Promise.allSettled(
    queries.map((query) => data.searchPullRequests(query, requestOptions)),
  );
  const results: DataResult<PullRequestItem[]>[] = [];
  const failures: unknown[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      results.push(outcome.value);
    } else {
      failures.push(outcome.reason);
    }
  }
  if (results.length === 0) {
    throw failures[0];
  }
  return merge(results, failures.map(toApiErrorInfo), options.limit);
}
