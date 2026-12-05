import { getSupabase } from "@/lib/supabase";

export interface ResumoCofre {
  total: number;
  transferidoNoDia: number;
}

/** Habilitar só após aplicar a migration e configurar login financeiro Supabase. */
export const COFRE_HABILITADO = process.env.NEXT_PUBLIC_COFRE_ENABLED === "true";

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
