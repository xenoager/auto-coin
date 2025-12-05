import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

@Injectable()
export class AuthService {
  constructor(private readonly supa: SupabaseService) {}

  async signUp(email: string, password: string) {
    const { data, error } = await this.supa.anon.auth.signUp({ email, password });
    if (error) throw error;
    if (data.user) await this.ensureProfile(data.user.id, data.user.email!);
    return data;
  }

  async signIn(email: string, password: string) {
    const { data, error } = await this.supa.anon.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const user = data.user;
    let profile = null;
    if (user) {
      const { data: p, error: e } = await this.supa.admin
        .from('profiles').select('*').eq('id', user.id).single();
      if (e) throw e;
      profile = p;
    }
    return { user, profile };
  }

  async ensureProfile(id: string, email: string) {
    const { data, error } = await this.supa.admin
      .from('profiles').select('id').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) {
      const { error: e2 } = await this.supa.admin.from('profiles').insert({ id, email });
      if (e2) throw e2;
    }
  }
}
