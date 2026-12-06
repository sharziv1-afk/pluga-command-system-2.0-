'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseEnv } from './env';
import { pageLock } from './pageLock';

let browserClient: SupabaseClient | null = null;

export function createSupabaseBrowserClient(): SupabaseClient {
  if (browserClient) return browserClient;

  const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
  // pageLock, not the default navigator.locks: on iPhone that lock can stay
  // held after the page is suspended and freeze every request (pageLock.ts).
  browserClient = createBrowserClient(supabaseUrl, supabaseAnonKey, { auth: { lock: pageLock } });

  return browserClient;
}
