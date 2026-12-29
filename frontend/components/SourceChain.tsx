/**
 * SourceChain — who broke the story, and who followed.
 *
 * The API returns `sources` deduplicated by publisher and ordered
 * oldest-first: `_card_articles` sorts on (story, published_date, id) and keeps
 * the first row per outlet, so `sources[0]` is the newsroom that filed first
 * and the rest are in the order they picked it up.
 *
 * That ordering was being thrown away. The card rendered
 * `sources.slice(0, 3).join(' · ')` as an anonymous grey run of names, which
 * reads as a list of tags — nothing signalled that the sequence carried
 * information, so nobody could learn it did. "Who broke it, and who followed"
 * is one of the four things the project's own README says the product is for,
 * and on the feed it was invisible.
 *
 * Naming the first outlet is also the honest way to present a corroboration
 * count. "9 outlets" invites the reading that nine newsrooms independently
 * established something; often eight of them are following one. Saying who was
 * first, and that the others came after, describes what actually happened.
 *
 * The count of followers comes from `independent_count`, not from the length of
 * this array: the API caps `sources` at five, so deriving "+N more" from the
 * array meant a story carried by twenty outlets and one carried by five both
 * reported the same followers.
 */

import { ArrowRight } from '@/components/icons';
import SourceLogo, { SourceLogoStack } from '@/components/SourceLogo';

interface SourceChainProps {
  /** Publishers, oldest-first, as returned by the API. */
  sources: string[];
  /** True total of independent publishers, which may exceed `sources`. */
  independentCount: number;
  variant?: 'lead' | 'inline';
  className?: string;
}

export default function SourceChain({
  sources,
  independentCount,
  variant = 'inline',
  className = '',
}: SourceChainProps) {
  if (sources.length === 0) return null;

  const [first, ...followers] = sources;
  const total = Math.max(independentCount, sources.length);
  const followerCount = total - 1;

  // ------------------------------------------------------------- inline
  //
  // One line for list rows. Brand logos give instant newsroom recognition; the
  // first outlet carries the emphasis and the rest are summarised by count.
  if (variant === 'inline') {
    return (
      <div className={`flex min-w-0 items-center gap-2 ${className}`}>
        {followerCount > 0 ? (
          <SourceLogoStack
            sources={sources}
            totalCount={total}
            max={4}
            size="xs"
            showOverflow={false}
          />
        ) : (
          <SourceLogo name={first} size="xs" />
        )}
        <p className="font-data min-w-0 truncate text-[11px] tabular-nums text-[var(--foreground-subtle)]">
          <span className="font-medium text-[var(--foreground-muted)]">{first}</span>
          {followerCount > 0 ? (
            <>
              {' broke it · '}
              {followerCount} {followerCount === 1 ? 'outlet' : 'outlets'} followed
            </>
          ) : (
            ' · sole source'
          )}
        </p>
      </div>
    );
  }

  // --------------------------------------------------------------- lead
  //
  // The hero has room to show the sequence itself rather than summarise it.
  return (
    <div className={`flex flex-wrap items-center gap-x-2.5 gap-y-1.5 ${className}`}>
      <span className="text-label text-[var(--foreground-subtle)]">Broke it</span>
      <span className="font-data inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--foreground)]">
        <SourceLogo name={first} size="sm" />
        <span>{first}</span>
      </span>

      {followers.length > 0 && (
        <>
          <ArrowRight size={12} className="self-center text-[var(--border-strong)]" />
          <span className="text-label text-[var(--foreground-subtle)]">
            then
          </span>
          <span className="font-data inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] tabular-nums text-[var(--foreground-muted)]">
            {followers.map((outlet) => (
              <span key={outlet} className="inline-flex items-center gap-1.5">
                <SourceLogo name={outlet} size="xs" />
                <span>{outlet}</span>
              </span>
            ))}
            {total > sources.length && (
              <span className="text-[var(--foreground-subtle)]">
                +{total - sources.length} more
              </span>
            )}
          </span>
        </>
      )}
    </div>
  );
}
