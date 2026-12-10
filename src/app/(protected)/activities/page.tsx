'use client';

import { PageHeader } from '@/components/layout/PageHeader';
import { ActivitiesBank } from '@/components/activities/ActivitiesBank';

export default function ActivitiesPage() {
  return (
    <div>
      <PageHeader
        title="מאגר פעילויות"
        subtitle="פעילויות ומערכים שאפשר לקחת ולהעביר למחלקה בלי הרבה תכנון, עם קבצים להורדה. כל אחד יכול להוסיף, וכולם רואים."
      />
      <ActivitiesBank />
    </div>
  );
}
