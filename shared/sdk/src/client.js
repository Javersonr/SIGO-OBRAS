/**
 * Cria e configura o Supabase client subjacente.
 */

import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * @param {Object} opts
 * @param {string} opts.supabaseUrl
 * @param {string} opts.supabaseAnonKey
 * @param {Object} [opts.options] — opções extras pro createClient do supabase-js
 * @param {Function} [opts.fetch] — `fetch` próprio de quem cria o cliente (vira o
 *   `global.fetch` do supabase-js: passa por ele toda chamada da Data API, do
 *   Auth, das functions e do Storage). O site usa para reconhecer a recusa da
 *   guarda de acesso (Lote 3) num ponto só, sem o SDK saber do site.
 */
export function createSupabase({ supabaseUrl, supabaseAnonKey, fetch, options = {} } = {}) {
  if (!supabaseUrl) throw new Error("createSupabase: supabaseUrl obrigatório");
  if (!supabaseAnonKey) throw new Error("createSupabase: supabaseAnonKey obrigatório");

  return createSupabaseClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
    },
    db: {
      schema: "public",
    },
    global: {
      headers: {
        "x-sigoobras-sdk-version": "0.1.0",
      },
      ...(typeof fetch === "function" ? { fetch } : {}),
    },
    ...options,
  });
}
