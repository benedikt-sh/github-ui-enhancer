import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createFakeWidgetData, dataResult } from '../../../test/fakes/widget-data.ts';
import { scopeSearchQuery } from '../../background/data/search-scope.ts';
import { ApiError } from '../../shared/errors.ts';
import type { RepoRef } from '../../shared/types.ts';
import { DEPENDENCY_BOTS } from './dependency-updates-config.ts';
import {
  BASE_QUERY,
  chunkRepos,
  DATA_LAYER_PREFIX,
  dependencyUpdatesQuery,
  dependencyUpdatesSearchUrl,
  MAX_QUERY_LENGTH,
  searchDependencyUpdates,
  searchQueries,
  sentQueryLength,
} from './dependency-updates-search.ts';
import { NOW, pullRequest, repo } from './dependency-updates.fixture.ts';

const now = (): Date => NOW;
const options = { limit: 10, forceRefresh: false, now };
const BOTS = DEPENDENCY_BOTS;
const BOTH_AUTHORS = 'author:app/dependabot author:app/renovate';

/** Owner with the maximum login length of 39 and an 80 character name. */
function longRepo(index: number): RepoRef {
  return {
    owner: `owner-${String(index).padStart(2, '0')}-${'o'.repeat(30)}`,
    name: `repo-${String(index).padStart(2, '0')}-${'n'.repeat(72)}`,
  };
}

describe('dependencyUpdatesQuery', () => {
  it('appends an author qualifier per bot and a repo qualifier per repository', () => {
    assert.equal(
      dependencyUpdatesQuery(BOTS, [repo('octo/api'), repo('acme/web')]),
      `${BASE_QUERY} ${BOTH_AUTHORS} repo:octo/api repo:acme/web`,
    );
    assert.equal(dependencyUpdatesQuery(BOTS, []), `${BASE_QUERY} ${BOTH_AUTHORS}`);
  });

  it('searches only the chosen bots', () => {
    assert.equal(
      dependencyUpdatesQuery(['renovate'], [repo('octo/api')]),
      `${BASE_QUERY} author:app/renovate repo:octo/api`,
    );
    assert.equal(
      dependencyUpdatesQuery(['dependabot'], [repo('octo/api')]),
      `${BASE_QUERY} author:app/dependabot repo:octo/api`,
    );
  });

  it('only finds open, unarchived pull requests, newest first', () => {
    assert.equal(BASE_QUERY, 'is:open archived:false sort:updated-desc');
  });

  it('names its repositories, so the data layer does not extend it', () => {
    const query = `${DATA_LAYER_PREFIX}${dependencyUpdatesQuery(BOTS, [repo('octo/api')])}`;
    const orgToken = { id: 'a', secret: 's', owner: 'acme', login: 'alice' };
    const personalToken = { id: 'p', secret: 's', owner: 'alice', login: 'alice' };
    const tokens = [orgToken, personalToken];
    assert.equal(scopeSearchQuery(query, orgToken, tokens), query);
    assert.equal(scopeSearchQuery(query, personalToken, tokens), query);
  });
});

describe('sentQueryLength', () => {
  it('counts the prefix of the data layer', () => {
    const repos = [repo('octo/api')];
    assert.equal(
      sentQueryLength(BOTS, repos),
      DATA_LAYER_PREFIX.length + dependencyUpdatesQuery(BOTS, repos).length,
    );
  });
});

describe('chunkRepos', () => {
  it('returns no chunks without repos', () => {
    assert.deepEqual(chunkRepos(BOTS, []), []);
  });

  it('keeps short repo lists in one chunk', () => {
    const repos = [repo('octo/api'), repo('octo/web'), repo('acme/tools')];
    assert.deepEqual(chunkRepos(BOTS, repos), [repos]);
  });

  it('splits long repo names into chunks below the query limit, keeping the order', () => {
    const repos = Array.from({ length: 30 }, (_, index) => ({
      owner: `organization-${index}`,
      name: `a-rather-long-repository-name-${index}`,
    }));
    const chunks = chunkRepos(BOTS, repos);

    assert.ok(chunks.length > 1);
    assert.deepEqual(chunks.flat(), repos);
    for (const chunk of chunks) {
      const sent = `${DATA_LAYER_PREFIX}${dependencyUpdatesQuery(BOTS, chunk)}`;
      assert.ok(sent.length < MAX_QUERY_LENGTH, `${sent.length} too long`);
    }
    // Greedy: adding the first repo of the next chunk would exceed the limit.
    for (let index = 0; index < chunks.length - 1; index += 1) {
      const next = chunks[index + 1]?.[0];
      assert.ok(next);
      assert.ok(sentQueryLength(BOTS, [...(chunks[index] ?? []), next]) >= MAX_QUERY_LENGTH);
    }
  });

  it('fits more repos into a chunk when fewer bots are searched', () => {
    const repos = Array.from({ length: 30 }, (_, index) =>
      repo(`octo/repo-${String(index).padStart(2, '0')}`),
    );
    const both = chunkRepos(BOTS, repos);
    const renovateOnly = chunkRepos(['renovate'], repos);

    assert.ok((renovateOnly[0]?.length ?? 0) > (both[0]?.length ?? 0));
    assert.deepEqual(renovateOnly.flat(), repos);
  });

  it('puts repos with maximum length names into chunks of their own', () => {
    const repos = [longRepo(1), longRepo(2), longRepo(3)];
    for (const entry of repos) {
      assert.ok(sentQueryLength(BOTS, [entry]) < MAX_QUERY_LENGTH);
    }
    assert.deepEqual(chunkRepos(BOTS, repos), [[longRepo(1)], [longRepo(2)], [longRepo(3)]]);
  });

  it('fits the longest possible repository alone with every bot', () => {
    const longest = { owner: 'o'.repeat(39), name: 'n'.repeat(100) };
    assert.ok(sentQueryLength(BOTS, [longest]) < MAX_QUERY_LENGTH);
  });

  it('still sends a repo that does not fit even alone', () => {
    const repos = [repo('octo/api'), repo('octo/web')];
    assert.deepEqual(chunkRepos(BOTS, repos, 10), [[repo('octo/api')], [repo('octo/web')]]);
  });

  it('splits exactly at the limit', () => {
    const two = [repo('octo/api'), repo('octo/web')];
    assert.deepEqual(chunkRepos(BOTS, two, sentQueryLength(BOTS, two) + 1), [two]);
    assert.deepEqual(chunkRepos(BOTS, two, sentQueryLength(BOTS, two)), [[two[0]], [two[1]]]);
  });
});

describe('searchQueries', () => {
  it('searches every bot on its own, per chunk of repositories', () => {
    const repos = [longRepo(1), longRepo(2)];
    assert.deepEqual(searchQueries(BOTS, repos), [
      dependencyUpdatesQuery(['dependabot'], [longRepo(1)]),
      dependencyUpdatesQuery(['dependabot'], [longRepo(2)]),
      dependencyUpdatesQuery(['renovate'], [longRepo(1)]),
      dependencyUpdatesQuery(['renovate'], [longRepo(2)]),
    ]);
    for (const query of searchQueries(BOTS, repos)) {
      assert.equal(query.match(/author:/g)?.length, 1);
    }
  });

  it('chunks the query of each bot below the limit', () => {
    const repos = Array.from({ length: 30 }, (_, index) => ({
      owner: `organization-${index}`,
      name: `a-rather-long-repository-name-${index}`,
    }));
    const queries = searchQueries(BOTS, repos);

    assert.ok(queries.length > 2);
    for (const query of queries) {
      assert.ok(DATA_LAYER_PREFIX.length + query.length < MAX_QUERY_LENGTH);
    }
    for (const bot of BOTS) {
      const own = queries.filter((query) => query.includes(`author:app/${bot}`));
      const named = own.flatMap((query) => query.match(/repo:\S+/g) ?? []);
      assert.deepEqual(
        named,
        repos.map((entry) => `repo:${entry.owner}/${entry.name}`),
      );
    }
  });

  it('has nothing to search without bots or repositories', () => {
    assert.deepEqual(searchQueries(BOTS, []), []);
    assert.deepEqual(searchQueries([], [repo('octo/api')]), []);
  });
});

describe('dependencyUpdatesSearchUrl', () => {
  it('links to the global pull request search of all bots and repositories', () => {
    assert.equal(
      dependencyUpdatesSearchUrl(BOTS, [repo('octo/api'), repo('acme/web')]),
      'https://github.com/search?type=pullrequests&q=is%3Apr%20is%3Aopen%20archived%3Afalse' +
        '%20sort%3Aupdated-desc%20author%3Aapp%2Fdependabot%20author%3Aapp%2Frenovate' +
        '%20repo%3Aocto%2Fapi%20repo%3Aacme%2Fweb',
    );
  });

  it('only names the chosen bots', () => {
    const url = new URL(dependencyUpdatesSearchUrl(['dependabot'], [repo('octo/api')]));
    assert.equal(
      url.searchParams.get('q'),
      'is:pr is:open archived:false sort:updated-desc author:app/dependabot repo:octo/api',
    );
  });
});

describe('searchDependencyUpdates', () => {
  it('returns an empty result without repos and does not search', async () => {
    const data = createFakeWidgetData();
    const result = await searchDependencyUpdates(data, BOTS, [], options);

    assert.deepEqual(result, {
      data: [],
      errors: [],
      fetchedAt: NOW.toISOString(),
      stale: false,
    });
    assert.equal(data.calls.length, 0);
  });

  it('searches each bot once for few repos and passes the options', async () => {
    const data = createFakeWidgetData();
    data.handle('searchPullRequests', async () => dataResult([pullRequest()]));
    const result = await searchDependencyUpdates(data, BOTS, [repo('octo/api')], {
      limit: 5,
      forceRefresh: true,
      now,
    });

    assert.deepEqual(data.callsTo('searchPullRequests'), [
      [`${BASE_QUERY} author:app/dependabot repo:octo/api`, { limit: 5, forceRefresh: true }],
      [`${BASE_QUERY} author:app/renovate repo:octo/api`, { limit: 5, forceRefresh: true }],
    ]);
    assert.deepEqual(result, dataResult([pullRequest()]));
  });

  it('fires the searches of all bots and chunks at once', () => {
    const data = createFakeWidgetData();
    data.handle('searchPullRequests', () => new Promise(() => {}));
    const repos = [longRepo(1), longRepo(2), longRepo(3)];
    void searchDependencyUpdates(data, BOTS, repos, options);

    assert.deepEqual(
      data.callsTo('searchPullRequests').map(([query]) => query),
      searchQueries(BOTS, repos),
    );
    assert.equal(data.callsTo('searchPullRequests').length, 6);
  });

  it('merges chunks, dedupes by id, sorts by update time and applies the limit', async () => {
    const data = createFakeWidgetData();
    const answers = [
      dataResult(
        [
          pullRequest({ id: 'A', updatedAt: '2026-11-26T08:00:00Z' }),
          pullRequest({ id: 'B', updatedAt: '2026-11-26T10:00:00Z' }),
        ],
        { fetchedAt: '2026-11-26T11:00:00.000Z', errors: [{ kind: 'network', message: 'a' }] },
      ),
      dataResult(
        [
          pullRequest({ id: 'C', updatedAt: '2026-11-26T11:00:00Z' }),
          pullRequest({ id: 'B', title: 'Duplicate', updatedAt: '2026-11-26T10:00:00Z' }),
          pullRequest({ id: 'D', updatedAt: '2026-11-25T10:00:00Z' }),
        ],
        { fetchedAt: '2026-11-26T09:00:00.000Z', stale: true },
      ),
      dataResult([pullRequest({ id: 'E', updatedAt: '2026-11-26T09:00:00Z' })], {
        fetchedAt: '2026-11-26T10:00:00.000Z',
        errors: [{ kind: 'rate_limited', message: 'b' }],
      }),
    ];
    let index = 0;
    data.handle('searchPullRequests', async () => {
      const answer = answers[index];
      index += 1;
      assert.ok(answer);
      return answer;
    });
    const result = await searchDependencyUpdates(
      data,
      ['dependabot'],
      [longRepo(1), longRepo(2), longRepo(3)],
      { ...options, limit: 4 },
    );

    assert.deepEqual(
      result.data.map((item) => item.id),
      ['C', 'B', 'E', 'A'],
    );
    assert.notEqual(result.data[1]?.title, 'Duplicate');
    assert.deepEqual(result.errors, [
      { kind: 'network', message: 'a' },
      { kind: 'rate_limited', message: 'b' },
    ]);
    assert.equal(result.fetchedAt, '2026-11-26T09:00:00.000Z');
    assert.equal(result.stale, true);
  });

  it('turns rejected chunks into errors when others succeed', async () => {
    const data = createFakeWidgetData();
    let index = 0;
    data.handle('searchPullRequests', async () => {
      index += 1;
      if (index === 2) {
        throw new ApiError({ kind: 'network', message: 'offline' });
      }
      return dataResult([pullRequest({ id: `PR_${index}` })]);
    });
    const result = await searchDependencyUpdates(
      data,
      ['dependabot'],
      [longRepo(1), longRepo(2)],
      options,
    );

    assert.deepEqual(
      result.data.map((item) => item.id),
      ['PR_1'],
    );
    assert.deepEqual(result.errors, [{ kind: 'network', message: 'offline' }]);
    assert.equal(result.stale, false);
  });

  it('keeps the pull requests of one bot when the searches of the other fail', async () => {
    const data = createFakeWidgetData();
    data.handle('searchPullRequests', async (query) => {
      if (query.includes('author:app/renovate')) {
        throw new ApiError({ kind: 'rate_limited', message: 'slow down' });
      }
      return dataResult([pullRequest({ id: query.includes(longRepo(1).name) ? 'A' : 'B' })]);
    });
    const result = await searchDependencyUpdates(
      data,
      BOTS,
      [longRepo(1), longRepo(2)],
      options,
    );

    assert.equal(data.callsTo('searchPullRequests').length, 4);
    assert.deepEqual(
      result.data.map((item) => item.id).sort(),
      ['A', 'B'],
    );
    assert.deepEqual(result.errors, [
      { kind: 'rate_limited', message: 'slow down' },
      { kind: 'rate_limited', message: 'slow down' },
    ]);
  });

  it('merges the pull requests of both bots newest first within the limit', async () => {
    const data = createFakeWidgetData();
    data.handle('searchPullRequests', async (query) =>
      query.includes('author:app/renovate')
        ? dataResult([
            pullRequest({ id: 'R1', updatedAt: '2026-11-26T11:30:00Z' }),
            pullRequest({ id: 'R2', updatedAt: '2026-11-26T08:00:00Z' }),
          ])
        : dataResult([
            pullRequest({ id: 'D1', updatedAt: '2026-11-26T10:00:00Z' }),
            pullRequest({ id: 'D2', updatedAt: '2026-11-26T09:00:00Z' }),
          ]),
    );
    const result = await searchDependencyUpdates(data, BOTS, [repo('octo/api')], {
      ...options,
      limit: 3,
    });

    assert.deepEqual(
      result.data.map((item) => item.id),
      ['R1', 'D1', 'D2'],
    );
  });

  it('rejects with the first error when every chunk fails', async () => {
    const data = createFakeWidgetData();
    let index = 0;
    data.handle('searchPullRequests', async () => {
      index += 1;
      throw new ApiError({ kind: 'internal', message: `failure ${index}` });
    });

    await assert.rejects(
      searchDependencyUpdates(data, BOTS, [longRepo(1), longRepo(2)], options),
      { message: 'failure 1' },
    );
  });
});
