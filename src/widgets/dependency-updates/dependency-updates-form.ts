import type { RepoRef } from '../../shared/types.ts';
import type { ConfigFormContext, Dispose } from '../../shared/widget.ts';
import { h, uniqueId } from '../../ui/dom.ts';
import { button, checkbox, formField, select, textInput } from '../../ui/forms.ts';
import { icon } from '../../ui/octicons.ts';
import {
  BOT_NAMES,
  DEPENDENCY_BOTS,
  generatedTitle,
  MAX_REPOS,
  parseDependencyUpdatesConfig,
  UPDATES_LIMITS,
} from './dependency-updates-config.ts';
import type { DependencyBot, DependencyUpdatesConfig } from './dependency-updates-config.ts';
import { repoMultiPicker } from './repo-multi-picker.ts';

export interface DependencyUpdatesFormEnvironment {
  /** Epoch milliseconds, for the recency ranking of the repo search. */
  now(): number;
}

export function renderDependencyUpdatesForm(
  target: HTMLElement,
  context: ConfigFormContext<DependencyUpdatesConfig>,
  env: DependencyUpdatesFormEnvironment,
): Dispose {
  const { config } = context;
  let repos: readonly RepoRef[] = config.repos;

  const titleInput = textInput({
    name: 'title',
    value: config.title ?? '',
    placeholder: generatedTitle(repos, config.bots),
  });

  const botErrorId = uniqueId('ghx-dependency-updates-bots-error');
  const botError = h(
    'p',
    { className: 'ghx-field__error', id: botErrorId, hidden: true },
    icon('alert'),
    'Choose at least one bot.',
  );
  const botBoxes = DEPENDENCY_BOTS.map((bot) => ({
    bot,
    box: checkbox({
      name: `bot-${bot}`,
      label: BOT_NAMES[bot],
      checked: config.bots.includes(bot),
      onChange: () => onBotsChange(),
    }),
  }));
  const chosenBots = (): DependencyBot[] =>
    botBoxes.filter(({ box }) => box.input.checked).map(({ bot }) => bot);
  const updatePlaceholder = (): void => {
    titleInput.placeholder = generatedTitle(repos, chosenBots());
  };
  const botField = h(
    'fieldset',
    { className: ['ghx-field', 'ghx-dependency-updates-form__bots'] },
    h('legend', { className: 'ghx-field__label' }, 'Pull requests by'),
    h(
      'div',
      { className: 'ghx-dependency-updates-form__bot-choices' },
      botBoxes.map(({ box }) => box.root),
    ),
    h(
      'p',
      { className: 'ghx-hint' },
      'Pull requests of the GitHub Apps app/dependabot and app/renovate. ' +
        'Self-hosted Renovate is not included.',
    ),
    botError,
  );
  const setBotError = (visible: boolean): void => {
    botError.hidden = !visible;
    botField.classList.toggle('ghx-field--invalid', visible);
    for (const { box } of botBoxes) {
      if (visible) {
        box.input.setAttribute('aria-invalid', 'true');
        box.input.setAttribute('aria-describedby', botErrorId);
      } else {
        box.input.removeAttribute('aria-invalid');
        box.input.removeAttribute('aria-describedby');
      }
    }
  };
  const onBotsChange = (): void => {
    updatePlaceholder();
    if (chosenBots().length > 0) {
      setBotError(false);
    }
  };

  const inputId = uniqueId('ghx-dependency-updates-repos');
  const errorId = `${inputId}-error`;
  const repoError = h(
    'p',
    { className: 'ghx-field__error', id: errorId, hidden: true },
    icon('alert'),
    'Choose at least one repository.',
  );

  const setRepoError = (visible: boolean): void => {
    repoError.hidden = !visible;
    repoField.classList.toggle('ghx-field--invalid', visible);
    if (visible) {
      picker.input.setAttribute('aria-invalid', 'true');
      picker.input.setAttribute('aria-describedby', errorId);
    } else {
      picker.input.removeAttribute('aria-invalid');
      picker.input.removeAttribute('aria-describedby');
    }
  };

  const picker = repoMultiPicker({
    data: context.data,
    signal: context.signal,
    now: env.now,
    selected: repos,
    inputId,
    onOpenSettings: null,
    onChange: (next) => {
      repos = next;
      updatePlaceholder();
      if (repos.length > 0) {
        setRepoError(false);
      }
    },
  });

  const repoField = h(
    'div',
    { className: 'ghx-field' },
    h(
      'label',
      { className: 'ghx-field__label', for: inputId },
      'Repositories',
      h('span', { className: 'ghx-field__required', 'aria-hidden': 'true' }, ' *'),
    ),
    picker.root,
    h('p', { className: 'ghx-hint' }, `Up to ${MAX_REPOS} repositories.`),
    repoError,
  );

  const limitSelect = select({
    name: 'limit',
    value: String(config.limit),
    options: UPDATES_LIMITS.map((limit) => ({ value: String(limit), label: String(limit) })),
  });
  const groupByRepo = checkbox({
    name: 'groupByRepo',
    label: 'Group by repository',
    checked: config.groupByRepo,
  });

  const onSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    const bots = chosenBots();
    setRepoError(repos.length === 0);
    setBotError(bots.length === 0);
    if (repos.length === 0) {
      picker.input.focus();
      return;
    }
    if (bots.length === 0) {
      botBoxes[0]?.box.input.focus();
      return;
    }
    context.submit(
      parseDependencyUpdatesConfig({
        repos,
        bots,
        title: titleInput.value,
        limit: Number(limitSelect.value),
        groupByRepo: groupByRepo.input.checked,
      }),
    );
  };

  const form = h(
    'form',
    { className: 'ghx-dependency-updates-form', novalidate: true, on: { submit: onSubmit } },
    formField({
      label: 'Title',
      control: titleInput,
      hint: 'Leave empty to name the widget after the repositories.',
    }),
    repoField,
    botField,
    formField({ label: 'Number of pull requests', control: limitSelect }),
    groupByRepo.root,
    h(
      'div',
      { className: 'ghx-dependency-updates-form__actions' },
      button({ label: 'Save', type: 'submit', variant: 'primary' }),
      button({ label: 'Cancel', onClick: () => context.cancel() }),
    ),
  );
  target.append(form);
  return () => form.remove();
}
