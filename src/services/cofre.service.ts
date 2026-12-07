import { getSupabase } from "@/lib/supabase";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface ResumoCofre {
  total: number;
  transferidoNoDia: number;
}

export interface TransferenciaCofre {
  id: string;
  valor: number;
  createdAt: string;
  data: string;
}

/** Habilitar só após aplicar as migrations do cofre. */
export const COFRE_HABILITADO = process.env.NEXT_PUBLIC_COFRE_ENABLED === "true";

/** Falha fechado se não puder confirmar que o modo legado continua seguro. */
export async function validarConfiguracaoCofre(): Promise<void> {
  const { data, error } = await getSupabase().from("cofre_ativacao").select("ativo").eq("id", true).single();
  if (error || !data || typeof data.ativo !== "boolean") throw new Error("Não foi possível verificar a ativação do cofre. Aplique a migration de controle antes de usar o caixa.");
  if (data.ativo && !COFRE_HABILITADO) throw new Error("O cofre já recebeu depósitos, mas está desativado nesta versão. Configure o cofre para consultar o caixa com segurança.");
}

/**
 * As RPCs operacionais do cofre são liberadas para a chave pública pelo banco.
 * Não criamos sessão de usuário: o app pode operar sem login ou Anonymous Sign-In.
 */
export async function obterClienteFilaAutenticado(): Promise<SupabaseClient> {
  return getSupabase();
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
  const cliente = await obterClienteFilaAutenticado();
  const { data, error } = await cliente.rpc("resumo_cofre_operacional", { p_dia_id: diaId }).single();
  if (error || !data || typeof data !== "object") throw new Error("Cofre indisponível. Verifique se as migrations do cofre foram aplicadas.");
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
  const cliente = await obterClienteFilaAutenticado();
  const { error } = await cliente.rpc("transferir_cofre_operacional", { p_dia_id: diaId, p_valor: valor, p_operacao_id: operacaoId });
  if (error) {
    // A função consulta o identificador existente antes destas duas validações.
    // Uma tentativa previamente gravada retornaria sucesso, inclusive após virar o dia.
    if (error.code === "P0001" && ["Valor maior que o saldo em caixa", "Só é possível transferir do caixa do dia atual"].includes(error.message)) {
      throw new TransferenciaRecusada(error.message);
    }
    if (error.code === "42501" || error.code === "PGRST202" || error.code === "PGRST301") {
      throw new Error("Configure as migrations do cofre no Supabase.");
    }
    throw error;
  }
}

export async function buscarHistoricoCofre(): Promise<TransferenciaCofre[]> {
  const cliente = await obterClienteFilaAutenticado();
  const { data, error } = await cliente.rpc("historico_cofre_operacional");
  if (error || !Array.isArray(data)) throw new Error("Não foi possível carregar o histórico do cofre.");
  return data.map((item) => {
    const row = item as { id: unknown; valor: number | string; created_at: unknown; data: unknown };
    const valor = Number(row.valor);
    if (typeof row.id !== "string" || typeof row.created_at !== "string" || typeof row.data !== "string" || !Number.isFinite(valor)) {
      throw new Error("Histórico do cofre inválido.");
    }
    return { id: row.id, valor, createdAt: row.created_at, data: row.data };
  });
}

export async function editarUltimoDepositoCofre(operacaoId: string, valor: number): Promise<void> {
  if (!Number.isFinite(valor) || valor <= 0 || Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-7) {
    throw new Error("Informe um valor válido.");
  }
  const cliente = await obterClienteFilaAutenticado();
  const { error } = await cliente.rpc("editar_ultimo_deposito_cofre", { p_operacao_id: operacaoId, p_valor: valor });
  if (error) {
    if (error.code === "42501" || error.code === "PGRST202" || error.code === "PGRST301") {
      throw new Error("Configure as migrations do cofre no Supabase.");
    }
    throw new Error(error.message);
  }
}
