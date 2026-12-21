import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, FormError, Icon, Modal, useToast } from '../../components/ui';
import { cn } from '../../lib/cn';
import { analyticsApi } from './analyticsApi';
import { ANALYTICS_KEY } from './useAnalytics';
import type { PositionResult } from './types';

/** The committee picks who is elected from the candidates who reached the pass mark. Nothing is ticked for them. */
function DeclareModal({ position, onClose }: { position: PositionResult; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [picked, setPicked] = useState<string[]>(position.declaration?.electedCandidateIds ?? []);
  const [note, setNote] = useState(position.declaration?.note ?? '');
  const declare = useMutation({
    mutationFn: () => analyticsApi.declare(position.id, { electedCandidateIds: picked, note }),
    onSuccess: (data) => {
      queryClient.setQueryData([ANALYTICS_KEY], data);
      toast({ title: `Declaration recorded for ${position.title}`, variant: 'success' });
      onClose();
    },
  });
  const qualified = position.candidates.filter((c) => c.approval?.reachedThreshold);
  const seats = position.maxSelections;
  const full = picked.length >= seats;

  return (
    <Modal
      open
      onClose={() => !declare.isPending && onClose()}
      title={`Declare the result: ${position.title}`}
      description={`Record the Electoral Committee’s decision. ${seats === 1 ? 'One seat' : `${seats} seats`} to fill.`}
      footer={
        <>
          <Button variant="secondary" disabled={declare.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={declare.isPending} onClick={() => declare.mutate()}>
            {picked.length === 0 ? 'Declare nobody elected' : `Declare ${picked.length} elected`}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {qualified.length === 0 ? (
          <p className="text-body-md text-on-surface-variant">No candidate reached the pass mark, so nobody can be declared elected.</p>
        ) : (
          <fieldset>
            <legend className="text-[0.8125rem] font-medium text-on-surface-variant mb-2">Candidates who reached the pass mark</legend>
            <ul className="space-y-2">
              {qualified.map((c) => {
                const on = picked.includes(c.id);
                const blocked = !on && full;
                return (
                  <li key={c.id}>
                    <label className={cn('flex items-center gap-3 rounded-xl border p-3.5', on ? 'border-primary bg-primary-soft' : 'border-outline-variant', blocked ? 'opacity-55' : 'cursor-pointer')}>
                      <input
                        type="checkbox"
                        className="w-4 h-4 shrink-0 accent-[var(--color-primary)]"
                        checked={on}
                        disabled={blocked}
                        onChange={() => setPicked(on ? picked.filter((x) => x !== c.id) : [...picked, c.id])}
                      />
                      <span className="flex-1 min-w-0 font-medium break-words">{c.name}</span>
                      <span className="text-[0.8125rem] text-secondary tabular">{c.approval!.yes.toLocaleString()} Yes</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {full && qualified.length > seats && (
              <p className="mt-2 text-[0.8125rem] text-secondary">{seats === 1 ? 'The seat is' : 'All seats are'} filled. Untick a candidate to choose someone else.</p>
            )}
          </fieldset>
        )}
        <div>
          <label htmlFor="declaration-note" className="block text-[0.8125rem] font-medium text-on-surface-variant mb-1.5">
            Note (optional)
          </label>
          <textarea
            id="declaration-note"
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Chosen by a run-off at the general meeting"
            className="w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-[0.9375rem] focus:border-primary focus:outline-none"
          />
          <p className="mt-1 text-[0.8125rem] text-secondary">Printed on the results document with your name.</p>
        </div>
        <FormError message={declare.error instanceof Error ? declare.error.message : null} />
      </div>
    </Modal>
  );
}

/** One position in a Yes/No/Abstain election: the count for each candidate, then the committee's declaration. */
export function ApprovalResult({ position, index, canDeclare }: { position: PositionResult; index: number; canDeclare: boolean }) {
  const [declaring, setDeclaring] = useState(false);
  const reached = position.candidates.filter((c) => c.approval?.reachedThreshold);
  const d = position.declaration;
  const elected = position.candidates.filter((c) => d?.electedCandidateIds.includes(c.id));
  return (
    <section aria-labelledby={`contest-${position.id}`} className="animate-rise" style={{ animationDelay: `${index * 70}ms` }}>
      <div className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b border-on-background">
        <div className="flex items-baseline gap-4">
          <span className="font-serif text-[1.5rem] text-outline tabular">{String(index + 1).padStart(2, '0')}</span>
          <h2 id={`contest-${position.id}`} className="font-serif text-[1.75rem] leading-tight">
            {position.title}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{position.maxSelections === 1 ? '1 seat' : `${position.maxSelections} seats`}</Badge>
          <Badge variant={reached.length > position.maxSelections ? 'warning' : 'neutral'}>{reached.length} reached pass mark</Badge>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[0.9375rem] tabular">
          <thead>
            <tr className="text-right">
              <th scope="col" className="eyebrow py-3 text-left font-normal">
                Candidate
              </th>
              {['Yes', 'No', 'Abstain', 'Needed', 'Yes %'].map((h) => (
                <th key={h} scope="col" className="eyebrow py-3 pl-4 text-right font-normal whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {position.candidates.map((c) => {
              const a = c.approval;
              if (!a) return null;
              return (
                <tr key={c.id} className="border-t border-outline-variant text-right">
                  <th scope="row" className="py-3.5 text-left font-medium min-w-[11rem]">
                    <span className="block">{c.name}</span>
                    <span className={cn('mt-0.5 inline-flex items-center gap-1 text-[0.8125rem] font-normal', a.reachedThreshold ? 'text-success' : 'text-secondary')}>
                      {a.reachedThreshold && <Icon name="check" size={13} />}
                      {a.reachedThreshold ? 'Reached pass mark' : a.required === null ? 'No votes counted' : `${(a.required - a.yes).toLocaleString()} short of pass mark`}
                    </span>
                  </th>
                  <td className="pl-4 font-semibold">{a.yes.toLocaleString()}</td>
                  <td className="pl-4">{a.no.toLocaleString()}</td>
                  <td className="pl-4">{a.abstain.toLocaleString()}</td>
                  <td className="pl-4">{a.required === null ? '—' : a.required.toLocaleString()}</td>
                  <td className="pl-4">{c.pct}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div
        className={cn(
          'mt-4 rounded-xl border px-4 py-4 flex flex-wrap items-center justify-between gap-3',
          d ? 'border-primary/20 bg-primary-soft' : 'border-outline-variant bg-surface-container-low'
        )}
      >
        <div className="min-w-0">
          {d ? (
            <>
              <p className="font-medium">{elected.length ? `Declared elected: ${elected.map((c) => c.name).join(', ')}` : 'Nobody was declared elected'}</p>
              <p className="mt-0.5 text-[0.8125rem] text-on-surface-variant">
                By {d.declaredByName} for the Electoral Committee, {new Date(d.declaredAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
              {d.note && <p className="mt-1 text-[0.875rem]">{d.note}</p>}
            </>
          ) : (
            <>
              <p className="font-medium">Awaiting declaration</p>
              <p className="mt-0.5 text-[0.8125rem] text-on-surface-variant">
                {reached.length > position.maxSelections
                  ? 'More candidates qualified than there are seats, so the Electoral Committee decides who fills them.'
                  : 'The Electoral Committee declares who is elected once voting has closed.'}
              </p>
            </>
          )}
        </div>
        {canDeclare && position.candidates.length > 0 && (
          <Button variant={d ? 'secondary' : 'primary'} onClick={() => setDeclaring(true)}>
            {d ? 'Change declaration' : 'Declare result'}
          </Button>
        )}
      </div>
      {declaring && <DeclareModal position={position} onClose={() => setDeclaring(false)} />}
    </section>
  );
}
