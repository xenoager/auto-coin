import { Injectable } from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

@Injectable()
export class SupabaseService {
  public readonly anon: SupabaseClient;
  public readonly admin: SupabaseClient;

  constructor() {
    const url = process.env.SUPABASE_URL!;
    const anon = process.env.SUPABASE_ANON_KEY!;
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    this.anon = createClient(url, anon, { auth: { persistSession: false } });
    this.admin = createClient(url, service, { auth: { persistSession: false } });
  }
}
