import { redirect } from 'next/navigation';

/**
 * Friendly alias for the public Source Trust Explorer & RSS Registry (`/rss`).
 */
export default function SourcesIndexPage(): never {
  redirect('/rss');
}
