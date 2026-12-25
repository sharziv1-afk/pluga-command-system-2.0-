import React from 'react';
import { cn } from '@/lib/utils';

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  lines?: number;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className, lines, ...props }) => {
  if (lines) {
    return (
      <div className={cn('space-y-2', className)} {...props}>
        {Array.from({ length: lines }).map((_, index) => (
          <div
            key={index}
            className={cn('command-skeleton h-3 rounded-full', index === lines - 1 && 'w-2/3')}
          />
        ))}
      </div>
    );
  }

  return <div className={cn('command-skeleton rounded-2xl', className)} {...props} />;
};

export const SkeletonCard: React.FC = () => {
  return (
    <div className="tactical-glass-card p-5">
      <Skeleton className="h-10 w-10" />
      <Skeleton lines={3} className="mt-4" />
    </div>
  );
};

/** The frame a page fills: title, one row of number cards, then content.
 *  Same rows and gaps as the real pages, so little moves when data arrives. */
export const PageSkeleton: React.FC = () => {
  return (
    <div className="space-y-6">
      <div className="mb-6 space-y-2 max-md:mb-4">
        <div className="command-skeleton h-7 w-52 rounded-lg" />
        <div className="command-skeleton h-4 w-72 max-w-full rounded" />
      </div>
      <div className="grid grid-cols-4 gap-3 max-sm:gap-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="command-skeleton h-20 rounded-[var(--radius-card)]" />
        ))}
      </div>
      <div className="command-skeleton h-64 rounded-[var(--radius-card)]" />
    </div>
  );
};
