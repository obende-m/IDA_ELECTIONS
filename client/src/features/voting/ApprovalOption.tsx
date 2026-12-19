import { cn } from '../../lib/cn';
import type { BallotCandidate, VoteChoice } from './types';

export const CHOICE_LABEL: Record<VoteChoice, string> = { YES: 'Yes', NO: 'No', ABSTAIN: 'Abstain' };
const CHOICES: VoteChoice[] = ['YES', 'NO', 'ABSTAIN'];

interface Props {
  candidate: BallotCandidate;
  initials: string;
  value?: VoteChoice;
  onChange: (v: VoteChoice) => void;
  index: number;
}

/** One candidate with three equal answers. All look the same when chosen, so the ballot never hints at a "right" one. */
export function ApprovalOption({ candidate, initials, value, onChange, index }: Props) {
  return (
    <li style={{ ['--i' as string]: index }}>
      <fieldset className={cn('rounded-2xl border bg-surface-container-lowest p-4 sm:p-5 transition-colors', value ? 'border-primary' : 'border-outline-variant')}>
        <legend className="sr-only">{candidate.name}</legend>
        <div className="flex items-center gap-4">
          {candidate.photoUrl ? (
            <img src={candidate.photoUrl} alt="" loading="lazy" className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl object-cover shrink-0 bg-surface-container" />
          ) : (
            <span
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-surface-container text-on-surface-variant flex items-center justify-center font-serif text-[1.25rem] shrink-0"
              aria-hidden="true"
            >
              {initials}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="font-serif text-[1.3rem] leading-tight break-words" aria-hidden="true">
              {candidate.name}
            </p>
            {candidate.bio && <p className="mt-1 text-[0.875rem] text-secondary">{candidate.bio}</p>}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {CHOICES.map((choice) => (
            <label
              key={choice}
              className={cn(
                'relative h-12 rounded-xl border-2 flex items-center justify-center font-medium cursor-pointer transition-colors',
                'focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary',
                value === choice ? 'bg-primary border-primary text-on-primary' : 'border-outline-variant hover:border-outline'
              )}
            >
              <input type="radio" name={`candidate-${candidate.id}`} value={choice} checked={value === choice} onChange={() => onChange(choice)} className="sr-only" />
              {CHOICE_LABEL[choice]}
            </label>
          ))}
        </div>
      </fieldset>
    </li>
  );
}
