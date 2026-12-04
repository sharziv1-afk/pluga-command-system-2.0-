'use client';

import { PageHeader } from '@/components/layout/PageHeader';
import { ActivitiesBank } from '@/components/activities/ActivitiesBank';

export default function ActivitiesPage() {
  return (
    <div>
      <PageHeader
        title="מאגר פעילויות"
        subtitle="פעילויות קצרות שאפשר לקחת ולהעביר למחלקה בלי הרבה תכנון. כל אחד יכול להוסיף, וכולם רואים."
      />
      <ActivitiesBank />
    </div>
  );
}
