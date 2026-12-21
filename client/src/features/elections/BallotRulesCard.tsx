import { useEffect, useState, type ReactNode } from 'react';
import { Button, Card, CardHeader, CardTitle, Icon, SelectField, useToast } from '../../components/ui';
import { cn } from '../../lib/cn';
import { PASS_MARKS, votesNeeded } from './rules';
import { useUpdateElection } from './useElection';
import type { Election, ElectionRules } from './types';

function pick(e: ElectionRules): ElectionRules {
  return {
    ballotSecrecy: e.ballotSecrecy,
    votingMethod: e.votingMethod,
    thresholdNumerator: e.thresholdNumerator,
    thresholdDenominator: e.thresholdDenominator,
    thresholdComparison: e.thresholdComparison,
    abstentionRule: e.abstentionRule,
    hideResultsUntilClose: e.hideResultsUntilClose,
    showOpenBallotNote: e.showOpenBallotNote,
  };
}

interface ChoiceCardsProps<T extends string> {
  name: string;
  legend: string;
  choices: { value: T; icon: string; title: string; text: string }[];
  value: T;
  disabled: boolean;
  onChange: (v: T) => void;
}

/** A question with its answers shown as cards, so what each one means can be read before choosing. */
function ChoiceCards<T extends string>({ name, legend, choices, value, disabled, onChange }: ChoiceCardsProps<T>) {
  return (
    <fieldset disabled={disabled}>
      <legend className="font-medium mb-3">{legend}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {choices.map((c) => {
          const on = c.value === value;
          return (
            <label
              key={c.value}
              className={cn(
                'relative flex gap-3 rounded-xl border p-4 transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary',
                on ? 'border-primary bg-primary-soft' : 'border-outline-variant',
                disabled ? !on && 'opacity-55' : 'cursor-pointer hover:border-outline'
              )}
            >
              <input type="radio" name={name} value={c.value} checked={on} onChange={() => onChange(c.value)} className="sr-only" />
              <Icon name={c.icon} size={18} className={cn('mt-0.5 shrink-0', on ? 'text-primary' : 'text-secondary')} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[0.9375rem]">{c.title}</span>
                <span className="mt-1 block text-[0.8125rem] text-on-surface-variant">{c.text}</span>
              </span>
              {on && <Icon name="check_circle" size={18} className="text-primary shrink-0" />}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function Section({ children }: { children: ReactNode }) {
  return <div className="pt-6 border-t border-outline-variant">{children}</div>;
}

/** How members vote, who can see it and what it takes to pass. Editable in draft only; the server enforces the same. */
export function BallotRulesCard({ election, canManage }: { election: Election; canManage: boolean }) {
  const { toast } = useToast();
  const update = useUpdateElection();
  const saved = pick(election);
  const savedKey = JSON.stringify(saved);
  const [rules, setRules] = useState<ElectionRules>(saved);
  useEffect(() => setRules(JSON.parse(savedKey) as ElectionRules), [savedKey]);

  const dirty = JSON.stringify(rules) !== savedKey;
  const isDraft = election.status === 'DRAFT';
  const disabled = !canManage || !isDraft || election.isLocked;
  const set = (patch: Partial<ElectionRules>) => setRules((r) => ({ ...r, ...patch }));
  const secret = rules.ballotSecrecy === 'SECRET';
  const exampleCounted = rules.abstentionRule === 'INCLUDED' ? 100 : 90;

  const save = async () => {
    try {
      await update.mutateAsync(rules);
      toast({ title: 'Ballot rules saved', variant: 'success' });
    } catch (err) {
      toast({ title: 'Could not save the rules', description: err instanceof Error ? err.message : undefined, variant: 'error' });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle kicker="Rules">Ballot rules</CardTitle>
      </CardHeader>
      <div className="p-5 sm:p-6 space-y-6">
        <p className="flex items-start gap-2 text-[0.875rem] text-on-surface-variant">
          <Icon name={isDraft ? 'info' : 'lock'} size={16} className="mt-0.5 shrink-0 text-secondary" />
          {isDraft ? 'Set these before voting opens. Once it opens, they are fixed for this election.' : 'Voting has opened, so these rules are fixed for this election.'}
        </p>

        <ChoiceCards
          name="ballotSecrecy"
          legend="Can anyone see how a member voted?"
          value={rules.ballotSecrecy}
          disabled={disabled}
          onChange={(ballotSecrecy) => set({ ballotSecrecy })}
          choices={[
            { value: 'SECRET', icon: 'visibility_off', title: 'Secret ballot', text: 'No account on this platform can look up how a member voted, not even a Super Admin. You can still see who has voted.' },
            { value: 'OPEN', icon: 'visibility', title: 'Open ballot', text: 'The Electoral Committee can look up each member’s vote to settle disputes. Every look-up is logged.' },
          ]}
        />
        {!secret && (
          <label className={cn('flex items-start gap-3', !disabled && 'cursor-pointer')}>
            <input
              type="checkbox"
              className="mt-1 w-4 h-4 shrink-0 accent-[var(--color-primary)]"
              checked={rules.showOpenBallotNote}
              disabled={disabled}
              onChange={(e) => set({ showOpenBallotNote: e.target.checked })}
            />
            <span>
              <span className="block font-medium">Tell voters this is an open ballot</span>
              <span className="mt-0.5 block text-[0.8125rem] text-secondary">
                {rules.showOpenBallotNote
                  ? 'Their ballot says: “Electoral Committee officials can look up how you voted if there is a dispute.”'
                  : 'Their ballot will not mention that officials can look up how they voted.'}
              </span>
            </span>
          </label>
        )}

        <Section>
          <ChoiceCards
            name="votingMethod"
            legend="How do members vote?"
            value={rules.votingMethod}
            disabled={disabled}
            onChange={(votingMethod) => set({ votingMethod })}
            choices={[
              { value: 'CHOOSE', icon: 'how_to_vote', title: 'Choose candidates', text: 'Members pick from the candidates for each position. The most votes win.' },
              { value: 'APPROVAL', icon: 'balance', title: 'Yes, No or Abstain on each candidate', text: 'Every candidate is voted on separately and must reach a pass mark. The committee then declares who is elected.' },
            ]}
          />
          {rules.votingMethod === 'APPROVAL' && (
            <div className="mt-5 rounded-xl bg-surface-container-low border border-outline-variant p-4 sm:p-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="To pass, Yes votes must be" disabled={disabled} value={rules.thresholdComparison} onChange={(e) => set({ thresholdComparison: e.target.value as ElectionRules['thresholdComparison'] })}>
                  <option value="AT_LEAST">At least</option>
                  <option value="MORE_THAN">More than</option>
                </SelectField>
                <SelectField
                  label="This share of the votes"
                  disabled={disabled}
                  value={`${rules.thresholdNumerator}/${rules.thresholdDenominator}`}
                  onChange={(e) => {
                    const [thresholdNumerator, thresholdDenominator] = e.target.value.split('/').map(Number);
                    set({ thresholdNumerator, thresholdDenominator });
                  }}
                >
                  {PASS_MARKS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </SelectField>
              </div>
              <SelectField label="Abstentions" disabled={disabled} value={rules.abstentionRule} onChange={(e) => set({ abstentionRule: e.target.value as ElectionRules['abstentionRule'] })}>
                <option value="EXCLUDED">Not counted: only Yes and No votes are measured</option>
                <option value="INCLUDED">Counted: an abstention has the same effect as a No</option>
              </SelectField>
              <p className="text-[0.875rem] text-on-surface-variant" aria-live="polite">
                <strong className="font-semibold">Example:</strong> 100 members vote and 10 of them abstain on a candidate. That candidate needs{' '}
                <strong className="font-semibold">{votesNeeded(rules, exampleCounted)} Yes votes</strong> to pass ({exampleCounted} votes counted).
              </p>
            </div>
          )}
        </Section>

        <Section>
          <label className={cn('flex items-start gap-3', !disabled && !secret && 'cursor-pointer')}>
            <input
              type="checkbox"
              className="mt-1 w-4 h-4 shrink-0 accent-[var(--color-primary)]"
              checked={secret || rules.hideResultsUntilClose}
              disabled={disabled || secret}
              onChange={(e) => set({ hideResultsUntilClose: e.target.checked })}
            />
            <span>
              <span className="block font-medium">Hide results from everyone until voting closes</span>
              <span className="mt-0.5 block text-[0.8125rem] text-secondary">
                {secret
                  ? 'Always on for a secret ballot: watching the counts change as members vote would reveal their choices.'
                  : 'Turnout stays visible. Candidates’ counts, results reports and individual votes do not.'}
              </span>
            </span>
          </label>
        </Section>

        {!disabled && (
          <div className="flex items-center gap-3">
            <Button disabled={!dirty} loading={update.isPending} onClick={save}>
              Save rules
            </Button>
            {dirty && (
              <Button variant="ghost" onClick={() => setRules(saved)}>
                Discard
              </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
