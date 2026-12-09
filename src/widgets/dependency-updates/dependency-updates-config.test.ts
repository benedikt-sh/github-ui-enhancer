import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BOT_NAMES,
  botOf,
  DEFAULT_TITLE,
  DEPENDENCY_BOTS,
  defaultDependencyUpdatesConfig,
  dependencyUpdatesTitle,
  generatedTitle,
  isUpdatesLimit,
  MAX_REPOS,
  normalizeTitle,
  parseBots,
  parseDependencyUpdatesConfig,
  parseRepos,
  repoKey,
  sameRepo,
} from './dependency-updates-config.ts';

describe('defaultDependencyUpdatesConfig', () => {
  it('starts without repositories and with every bot', () => {
    assert.deepEqual(defaultDependencyUpdatesConfig(), {
      repos: [],
      bots: ['dependabot', 'renovate'],
      title: null,
      limit: 10,
      groupByRepo: false,
    });
  });
});

describe('isUpdatesLimit', () => {
  it('accepts only the offered limits', () => {
    assert.equal(isUpdatesLimit(5), true);
    assert.equal(isUpdatesLimit(50), true);
    assert.equal(isUpdatesLimit(7), false);
    assert.equal(isUpdatesLimit('10'), false);
  });
});

describe('repoKey and sameRepo', () => {
  it('compare repositories case-insensitively', () => {
    assert.equal(repoKey({ owner: 'Octo', name: 'API' }), 'octo/api');
    assert.equal(sameRepo({ owner: 'Octo', name: 'API' }, { owner: 'octo', name: 'api' }), true);
    assert.equal(sameRepo({ owner: 'octo', name: 'api' }, { owner: 'octo', name: 'web' }), false);
  });
});

describe('parseRepos', () => {
  it('returns an empty list for non-arrays', () => {
    assert.deepEqual(parseRepos(undefined), []);
    assert.deepEqual(parseRepos('octo/api'), []);
    assert.deepEqual(parseRepos({ owner: 'octo', name: 'api' }), []);
  });

  it('accepts refs and full names and drops invalid entries', () => {
    assert.deepEqual(
      parseRepos([
        { owner: 'octo', name: 'api' },
        'acme/web',
        ' acme/tools ',
        'not a repo',
        'a/b/c',
        { owner: 'octo' },
        { owner: 'bad owner', name: 'x' },
        42,
        null,
      ]),
      [
        { owner: 'octo', name: 'api' },
        { owner: 'acme', name: 'web' },
        { owner: 'acme', name: 'tools' },
      ],
    );
  });

  it('deduplicates case-insensitively and keeps the first spelling', () => {
    assert.deepEqual(parseRepos(['Octo/Api', 'octo/api', { owner: 'OCTO', name: 'API' }]), [
      { owner: 'Octo', name: 'Api' },
    ]);
  });

  it('keeps at most the maximum number of repositories', () => {
    const many = Array.from({ length: MAX_REPOS + 5 }, (_, index) => `octo/repo-${index}`);
    const repos = parseRepos(many);
    assert.equal(repos.length, MAX_REPOS);
    assert.deepEqual(repos.at(-1), { owner: 'octo', name: `repo-${MAX_REPOS - 1}` });
  });
});

describe('parseBots', () => {
  it('keeps known bots in their fixed order, once each', () => {
    assert.deepEqual(parseBots(['renovate']), ['renovate']);
    assert.deepEqual(parseBots(['renovate', 'dependabot', 'renovate']), [
      'dependabot',
      'renovate',
    ]);
    assert.deepEqual(parseBots(['dependabot', 'snyk', 3, null]), ['dependabot']);
  });

  it('falls back to every bot when none is left', () => {
    assert.deepEqual(parseBots(undefined), [...DEPENDENCY_BOTS]);
    assert.deepEqual(parseBots('renovate'), [...DEPENDENCY_BOTS]);
    assert.deepEqual(parseBots([]), [...DEPENDENCY_BOTS]);
    assert.deepEqual(parseBots(['snyk']), [...DEPENDENCY_BOTS]);
  });

  it('names every bot', () => {
    assert.deepEqual(
      DEPENDENCY_BOTS.map((bot) => BOT_NAMES[bot]),
      ['Dependabot', 'Renovate'],
    );
  });
});

describe('botOf', () => {
  const actor = (login: string) => ({ login, avatarUrl: '', url: '' });

  it('recognizes the bot accounts with and without the REST suffix', () => {
    assert.equal(botOf(actor('dependabot')), 'dependabot');
    assert.equal(botOf(actor('renovate')), 'renovate');
    assert.equal(botOf(actor('dependabot[bot]')), 'dependabot');
    assert.equal(botOf(actor('Renovate[bot]')), 'renovate');
  });

  it('returns null for other and deleted authors', () => {
    assert.equal(botOf(actor('octocat')), null);
    assert.equal(botOf(actor('renovate-bot')), null);
    assert.equal(botOf(null), null);
  });
});

describe('normalizeTitle', () => {
  it('trims and maps empty or invalid values to null', () => {
    assert.equal(normalizeTitle('  Deps  '), 'Deps');
    assert.equal(normalizeTitle('   '), null);
    assert.equal(normalizeTitle(3), null);
  });
});

describe('parseDependencyUpdatesConfig', () => {
  it('falls back to the defaults for non-objects', () => {
    assert.deepEqual(parseDependencyUpdatesConfig(null), defaultDependencyUpdatesConfig());
    assert.deepEqual(parseDependencyUpdatesConfig([]), defaultDependencyUpdatesConfig());
    assert.deepEqual(parseDependencyUpdatesConfig('x'), defaultDependencyUpdatesConfig());
  });

  it('parses a complete config', () => {
    assert.deepEqual(
      parseDependencyUpdatesConfig({
        repos: ['octo/api', { owner: 'acme', name: 'web' }],
        bots: ['renovate'],
        title: ' Updates ',
        limit: 20,
        groupByRepo: true,
      }),
      {
        repos: [
          { owner: 'octo', name: 'api' },
          { owner: 'acme', name: 'web' },
        ],
        bots: ['renovate'],
        title: 'Updates',
        limit: 20,
        groupByRepo: true,
      },
    );
  });

  it('falls back per field', () => {
    assert.deepEqual(
      parseDependencyUpdatesConfig({
        repos: 'octo/api',
        bots: 'renovate',
        title: 1,
        limit: 7,
        groupByRepo: 'yes',
      }),
      defaultDependencyUpdatesConfig(),
    );
  });

  it('shows both bots in configs stored before Renovate was supported', () => {
    const config = parseDependencyUpdatesConfig({ repos: ['octo/api'], limit: 5 });
    assert.deepEqual(config.bots, ['dependabot', 'renovate']);
  });
});

describe('generatedTitle and dependencyUpdatesTitle', () => {
  const api = { owner: 'octo', name: 'api' };
  const web = { owner: 'octo', name: 'web' };

  it('derives the title from the repositories', () => {
    assert.equal(generatedTitle([], DEPENDENCY_BOTS), DEFAULT_TITLE);
    assert.equal(generatedTitle([api], DEPENDENCY_BOTS), 'Dependency updates: octo/api');
    assert.equal(generatedTitle([api, web], DEPENDENCY_BOTS), 'Dependency updates: 2 repositories');
  });

  it('names a single bot instead', () => {
    assert.equal(generatedTitle([], ['renovate']), 'Renovate');
    assert.equal(generatedTitle([api], ['dependabot']), 'Dependabot: octo/api');
    assert.equal(generatedTitle([api, web], ['renovate']), 'Renovate: 2 repositories');
    assert.equal(generatedTitle([api], []), 'Dependency updates: octo/api');
  });

  it('prefers a custom title', () => {
    const config = { ...defaultDependencyUpdatesConfig(), repos: [api] };
    assert.equal(dependencyUpdatesTitle(config), 'Dependency updates: octo/api');
    assert.equal(dependencyUpdatesTitle({ ...config, title: 'Mine' }), 'Mine');
  });
});
