import AskTrigger from './AskTrigger';
import { RevealLine } from './EditorialMotion';
import type { Edition } from '@/lib/editions';

/**
 * The unified header of a feed or edition desk.
 *
 * Designed as one calm, svh-proportioned editorial masthead so `/record` and
 * `/developing` never stack multiple redundant headers before the first story.
 *
 * `heading` lets The Wire's front page title its feed "Latest on the wire"
 * beneath the editorial front-page half.
 * `inlineControl` lets single-control editions (such as The Record's Topic
 * menu) sit right beside AskTrigger on the same row.
 * `controls` embeds a compact filter bar directly inside the masthead foot
 * without creating a second stacked chrome band.
 */

interface EditionBarProps {
  current: Edition;
  titleOverride?: string;
  heading?: string;
  orientation: string;
  status?: React.ReactNode;
  onAsk: () => void;
  /** Set as an <h2> under a page that already has its own lead. */
  asSection?: boolean;
  /** Optional inline control placed beside AskTrigger (e.g. TopicFilter on The Record). */
  inlineControl?: React.ReactNode;
  /** Optional compact filter row integrated cleanly into the masthead foot. */
  controls?: React.ReactNode;
}

export default function EditionBar({
  current,
  titleOverride,
  heading,
  orientation,
  status,
  onAsk,
  asSection = false,
  inlineControl,
  controls,
}: EditionBarProps) {
  const title = heading ?? titleOverride ?? current.name;
  const Heading = asSection ? 'h2' : 'h1';

  return (
    <header
      className={`${
        asSection
          ? 'mb-6 border-t border-[var(--border)] pt-10 sm:pt-12'
          : 'mb-5 sm:mb-6'
      }`}
    >
      <div className="border-b border-[var(--border)] pb-4 sm:pb-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <p className="eyebrow mb-2">
              {titleOverride ? 'Topic' : current.name}
              <span className="text-[var(--foreground-subtle)]">
                · {current.rubric}
              </span>
            </p>
            <Heading
              className={`font-display text-balance text-[var(--foreground)] ${
                asSection
                  ? 'text-display-xl'
                  : 'text-[clamp(2.15rem,3.6vw+0.7rem,3.35rem)] leading-[0.98] tracking-[-0.024em]'
              }`}
            >
              <RevealLine immediate={!asSection}>{title}</RevealLine>
            </Heading>
            <p
              className="text-body-sm measure mt-2 text-[var(--foreground-muted)] sm:text-[0.9375rem]"
              aria-live="polite"
            >
              {orientation}
            </p>
          </div>

          <div className="flex shrink-0 flex-col items-start gap-2.5 lg:items-end">
            <div className="flex flex-wrap items-center gap-2.5">
              {inlineControl}
              <div data-cursor="ask">
                <AskTrigger onClick={onAsk} />
              </div>
            </div>
            {status}
          </div>
        </div>

        {controls && (
          <div className="mt-4 border-t border-[var(--border)]/75 pt-3.5">
            {controls}
          </div>
        )}
      </div>
    </header>
  );
}
