import { PageSkeleton } from '@/components/ui/Skeleton';

// Shown inside the app shell while the next page's server payload loads, so a
// click on the sidebar or bottom nav responds immediately instead of leaving
// the previous page on screen with no sign anything is happening.
export default function ProtectedLoading() {
  return (
    <div aria-busy="true" aria-label="טוען">
      <PageSkeleton />
    </div>
  );
}
