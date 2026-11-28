import { APPLICATION_STATUS_LABELS, type LoanApplication } from '../types/domain';
import { formatDateTime } from '../utils/dates';
import { cx } from './ui-utils';

type StepState = 'done' | 'current' | 'upcoming' | 'failed';
interface Step {
  label: string;
  state: StepState;
  when?: string | null;
}

function buildSteps(app: LoanApplication): Step[] {
  const { status } = app;
  const submitted = status !== 'draft' && !(status === 'cancelled' && !app.submitted_at);
  const decided = status === 'approved' || status === 'rejected';
  const steps: Step[] = [
    { label: 'Draft saved', state: 'done', when: app.created_at },
    { label: 'Submitted', state: submitted ? 'done' : status === 'draft' ? 'current' : 'upcoming', when: app.submitted_at },
    {
      label: 'Under review',
      state: status === 'under_review' ? 'current' : decided ? 'done' : 'upcoming',
      when: undefined,
    },
  ];
  if (status === 'cancelled') {
    steps.push({ label: APPLICATION_STATUS_LABELS.cancelled, state: 'failed', when: app.updated_at });
  } else {
    steps.push({
      label: status === 'rejected' ? 'Rejected' : 'Approved',
      state: status === 'approved' ? 'done' : status === 'rejected' ? 'failed' : 'upcoming',
      when: decided ? app.reviewed_at : undefined,
    });
  }
  if (status === 'approved') steps.push({ label: 'Loan created', state: 'done', when: app.reviewed_at });
  return steps;
}

const DOT: Record<StepState, string> = {
  done: 'bg-crop text-white',
  current: 'bg-gold text-gold-ink ring-4 ring-gold/30',
  upcoming: 'bg-line text-ink-muted',
  failed: 'bg-danger text-white',
};

/** Horizontal on wider cards, vertical on narrow ones. Built only from real loan_applications columns. */
export default function ApplicationTimeline({ application }: { application: LoanApplication }) {
  const steps = buildSteps(application);
  return (
    <ol aria-label="Application progress" className="grid gap-3 sm:grid-flow-col sm:auto-cols-fr">
      {steps.map((step, index) => (
        <li key={step.label} className="flex items-start gap-3 sm:flex-col sm:gap-2" aria-current={step.state === 'current' ? 'step' : undefined}>
          <span className="flex items-center gap-2 sm:w-full">
            <span className={cx('inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold', DOT[step.state])}>
              {step.state === 'done' ? '✓' : step.state === 'failed' ? '!' : index + 1}
            </span>
            <span aria-hidden="true" className={cx('hidden h-px flex-1 sm:block', index === steps.length - 1 ? 'sm:hidden' : step.state === 'done' ? 'bg-crop' : 'bg-line')} />
          </span>
          <span className="min-w-0">
            <span className={cx('block text-sm font-medium', step.state === 'upcoming' ? 'text-ink-muted' : 'text-ink')}>{step.label}</span>
            {step.when && <span className="block text-xs text-ink-muted tabular-nums">{formatDateTime(step.when)}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
