import { getSupabase } from "@/lib/supabase";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface ResumoCofre {
  total: number;
  transferidoNoDia: number;
}

/** Habilitar só após aplicar a migration e configurar login financeiro Supabase. */
export const COFRE_HABILITADO = process.env.NEXT_PUBLIC_COFRE_ENABLED === "true";

/** Falha fechado se não puder confirmar que o modo legado continua seguro. */
export async function validarConfiguracaoCofre(): Promise<void> {
  const { data, error } = await getSupabase().from("cofre_ativacao").select("ativo").eq("id", true).single();
  if (error || !data || typeof data.ativo !== "boolean") throw new Error("Não foi possível verificar a ativação do cofre. Aplique a migration de controle antes de usar o caixa.");
  if (data.ativo && !COFRE_HABILITADO) throw new Error("O cofre já recebeu depósitos, mas está desativado nesta versão. Configure o cofre para consultar o caixa com segurança.");
}

let filaAnonima: SupabaseClient | null = null;
let iniciandoSessaoFila: Promise<SupabaseClient> | null = null;

/** Reutiliza sessão autenticada ou sessão anônima isolada do login financeiro. */
export async function obterClienteFilaAutenticado(): Promise<SupabaseClient> {
  const cliente = getSupabase();
  const { data, error } = await cliente.auth.getSession();
  if (error) throw new Error("Não foi possível verificar a sessão Supabase. Tente novamente.");
  if (data.session) return cliente;
  if (process.env.NEXT_PUBLIC_FILA_ANON_AUTH_ENABLED !== "true") throw new Error("Configure o acesso anônimo autenticado da fila para usar o cofre.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const chave = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !chave) throw new Error("Supabase não configurado.");
  if (!filaAnonima) filaAnonima = createClient(url, chave, { auth: { storageKey: "garagem-fila-anon-auth-v1", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const isolado = filaAnonima;
  if (!iniciandoSessaoFila) {
    iniciandoSessaoFila = (async () => {
      const { data: sessao, error: erroSessao } = await isolado.auth.getSession();
      if (erroSessao) throw new Error("Não foi possível verificar a sessão anônima da fila.");
      if (sessao.session) return isolado;
      const { error: erroAnonimo } = await isolado.auth.signInAnonymously();
      if (erroAnonimo) throw new Error("Não foi possível iniciar a sessão da fila. Habilite o login anônimo Supabase e verifique seus limites de acesso.");
      return isolado;
    })().finally(() => { iniciandoSessaoFila = null; });
  }
  return iniciandoSessaoFila;
}

export async function garantirDiaAtualComCofre(): Promise<string> {
  const cliente = await obterClienteFilaAutenticado();
  const { data, error } = await cliente.rpc("garantir_dia_atual_fila");
  if (error) {
    if (error.code === "PGRST202") throw new Error("A migration para iniciar o dia com cofre ainda não foi aplicada.");
    throw error;
  }
  if (typeof data !== "string") throw new Error("Não foi possível confirmar o dia iniciado.");
  return data;
}

/** O banco confirmou que a operação não foi executada. */
export class TransferenciaRecusada extends Error {}

/** Não trata erro de acesso como saldo zero: os valores seriam incorretos. */
export async function buscarResumoCofre(diaId: string): Promise<ResumoCofre> {
  const { data: auth, error: authError } = await getSupabase().auth.getUser();
  if (authError || auth.user?.app_metadata?.financeiro !== true) {
    throw new Error("Cofre indisponível: entre com uma conta financeira autorizada no Supabase.");
  }
  const { data, error } = await getSupabase().rpc("resumo_cofre", { p_dia_id: diaId }).single();
  if (error || !data || typeof data !== "object") throw new Error("Cofre indisponível. Configure a migration e o acesso financeiro autenticado no Supabase.");
  const row = data as { total: number | string; transferido_no_dia: number | string };
  const total = Number(row.total);
  const transferidoNoDia = Number(row.transferido_no_dia);
  if (!Number.isFinite(total) || !Number.isFinite(transferidoNoDia)) throw new Error("Valor inválido no histórico do cofre.");
  return { total, transferidoNoDia };
}

export async function transferirParaCofre(diaId: string, valor: number, operacaoId: string): Promise<void> {
  if (!Number.isFinite(valor) || valor <= 0 || Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-7) {
    throw new Error("Informe um valor válido.");
  }
  const { error } = await getSupabase().rpc("transferir_para_cofre", { p_dia_id: diaId, p_valor: valor, p_operacao_id: operacaoId });
  if (error) {
    // A função consulta o identificador existente antes destas duas validações.
    // Uma tentativa previamente gravada retornaria sucesso, inclusive após virar o dia.
    if (error.code === "P0001" && ["Valor maior que o saldo em caixa", "Só é possível transferir do caixa do dia atual"].includes(error.message)) {
      throw new TransferenciaRecusada(error.message);
    }
    if (error.code === "42501" || error.code === "PGRST202" || error.code === "PGRST301") {
      throw new Error("Configure a migration do cofre e entre com uma conta autorizada no Supabase.");
    }
    throw error;
  }
}
