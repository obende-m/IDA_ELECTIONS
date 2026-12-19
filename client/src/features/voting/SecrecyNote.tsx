import { Icon } from '../../components/ui';
import type { Ballot } from './types';

/** Tells the voter, before they choose, who will be able to see their vote. The committee can switch the open ballot note off. */
export function SecrecyNote({ election }: { election: Ballot['election'] }) {
  if (!election.ballotSecrecy) return null;
  const secret = election.ballotSecrecy === 'SECRET';
  if (!secret && election.showOpenBallotNote === false) return null;
  return (
    <p className="mt-4 flex items-start gap-2 text-[0.875rem] text-on-surface-variant">
      <Icon name={secret ? 'visibility_off' : 'visibility'} size={16} className="mt-0.5 shrink-0 text-secondary" />
      {secret
        ? 'Secret ballot. The committee can see that you voted, but not how.'
        : 'Open ballot. Electoral Committee officials can look up how you voted if there is a dispute.'}
    </p>
  );
}
