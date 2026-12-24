import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** The build now live, for AppUpdateNotice. Public: it is only a commit id. */
export function GET() {
  return NextResponse.json(
    { version: process.env.APP_VERSION || null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
