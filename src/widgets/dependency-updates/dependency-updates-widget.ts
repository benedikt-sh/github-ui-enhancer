import type { WidgetDefinition } from '../../shared/widget.ts';
import {
  defaultDependencyUpdatesConfig,
  dependencyUpdatesTitle,
  parseDependencyUpdatesConfig,
} from './dependency-updates-config.ts';
import type { DependencyUpdatesConfig } from './dependency-updates-config.ts';
import { renderDependencyUpdatesForm } from './dependency-updates-form.ts';
import { mountDependencyUpdates } from './dependency-updates-view.ts';
import type { Clock } from './dependency-updates-view.ts';

export const DEPENDENCY_UPDATES_TYPE = 'dependency-updates';

/** The widget only covered Dependabot before Renovate was added. */
export const LEGACY_TYPES = ['dependabot-prs'];

export interface DependencyUpdatesWidgetOptions {
  /** Reference time for relative timestamps and the repo search ranking. */
  readonly now?: Clock;
}

export function createDependencyUpdatesWidget(
  options: DependencyUpdatesWidgetOptions = {},
): WidgetDefinition<DependencyUpdatesConfig> {
  const clock = options.now ?? (() => new Date());
  return {
    type: DEPENDENCY_UPDATES_TYPE,
    title: 'Dependency updates',
    description: 'Open Dependabot and Renovate pull requests of selected repositories.',
    singleton: false,
    legacyTypes: LEGACY_TYPES,
    presets: [],
    defaultConfig: defaultDependencyUpdatesConfig,
    parseConfig: parseDependencyUpdatesConfig,
    instanceTitle: dependencyUpdatesTitle,
    mount: (target, context, config) => mountDependencyUpdates(target, context, config, clock),
    renderConfig: (target, context) =>
      renderDependencyUpdatesForm(target, context, { now: () => clock().getTime() }),
  };
}

export const dependencyUpdatesWidget = createDependencyUpdatesWidget();
