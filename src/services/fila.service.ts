import { getSupabase } from "@/lib/supabase";
import { normalizarTelefone, salvarCliente } from "@/services/clientes.service";
import { COFRE_HABILITADO, obterClienteFilaAutenticado, validarConfiguracaoCofre } from "@/services/cofre.service";
import type { ClienteVeiculo, FilaLavagemItem, FilaLavagemStatus } from "@/types";

export type ModeloFila = "hatch" | "sedan" | "suv" | "camionete" | "camionete_dupla";

export const MODELO_FILA_OPCOES: { value: ModeloFila; label: string }[] = [
  { value: "hatch", label: "Hatch" },
  { value: "sedan", label: "Sedan" },
  { value: "suv", label: "SUV" },
  { value: "camionete", label: "Caminhonete (CS)" },
  { value: "camionete_dupla", label: "Caminhonete (CD)" },
];

export const MODELO_FILA_LABELS: Record<ModeloFila, string> = {
  hatch: "Hatch",
  sedan: "Sedan",
  suv: "SUV",
  camionete: "Caminhonete (CS)",
  camionete_dupla: "Caminhonete (CD)",
};

/** Não oferecer cobrança duplicada quando o nome antigo é equivalente ou ambíguo. */
export function servicoLegadoPodeSerIgual(nomeHistorico: string, opcao: { chave: string; nome: string }): boolean {
  const normalizar = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const partes = nomeHistorico.split(" + ").map(normalizar);
  if (partes.includes(normalizar(opcao.nome))) return true;
  if (!opcao.chave.startsWith("m:")) return false;
  const modelo = opcao.chave.slice(2) as ModeloFila;
  return partes.some((parte) => {
    if (modelo === "hatch") return parte.includes("hatch");
    if (modelo === "sedan") return parte.includes("sedan");
    if (modelo === "suv") return parte.includes("suv");
    const caminhonete = /caminhonete|camionete|strada|saveiro|pickup/.test(parte);
    if (!caminhonete) return false;
    const simples = /\(cs\)|cabine simples/.test(parte);
    const dupla = /\(cd\)|cabine dupla/.test(parte);
    return modelo === "camionete" ? !dupla || simples : !simples || dupla;
  });
}

export function normalizarPlaca(placa: string): string {
  return placa.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7);
}

export function normalizarWhatsapp(whatsapp: string): string {
  return whatsapp.replace(/\D/g, "").slice(0, 13);
}

export function formatarWhatsappInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 7) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  }
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function mapCliente(row: ClienteVeiculo): ClienteVeiculo {
  return { ...row, visitas: Number(row.visitas) || 1 };
}

function mapFila(row: FilaLavagemItem): FilaLavagemItem {
  return {
    ...row,
    servico_valor: Number(row.servico_valor) || 0,
    polimento: Boolean(row.polimento),
    servico_valor_base: Number(row.servico_valor_base) || 0,
    servico_extra_valor: Number(row.servico_extra_valor) || 0,
    servico_extra_descricao: row.servico_extra_descricao ?? null,
    entrada_id: row.entrada_id ?? null,
  };
}

export async function buscarClientePorPlaca(
  placa: string
): Promise<ClienteVeiculo | null> {
  const placaNorm = normalizarPlaca(placa);
  if (placaNorm.length < 7) return null;

  const { data, error } = await getSupabase()
    .from("clientes_veiculos")
    .select("*")
    .eq("placa", placaNorm)
    .maybeSingle();

  if (error) throw error;
  return data ? mapCliente(data) : null;
}

/** Lista completa de clientes (só painel financeiro). */
export async function listarClientesVeiculos(): Promise<ClienteVeiculo[]> {
  const resultado: ClienteVeiculo[] = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await getSupabase().from("clientes_veiculos")
      .select("*").order("id").range(inicio, inicio + 999);
    if (error) throw error;
    resultado.push(...(data ?? []).map(mapCliente));
    if ((data?.length ?? 0) < 1000) return resultado;
  }
}

/** Histórico completo da fila, incluindo cadastros feitos sem a tabela clientes. */
export async function listarHistoricoClientesFila(): Promise<FilaLavagemItem[]> {
  const resultado: FilaLavagemItem[] = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await getSupabase().from("fila_lavagem")
      .select("*").order("id").range(inicio, inicio + 999);
    if (error) throw error;
    resultado.push(...(data ?? []).map(mapFila));
    if ((data?.length ?? 0) < 1000) return resultado;
  }
}

/** Altera os dados de um atendimento ainda em andamento. */
export async function editarDadosFila(original: FilaLavagemItem, params: { nomeCarro: string; nomeProprietario: string; whatsapp: string; servico?: { nome: string; valorBase: number; valorTotal: number; servicoId: string | null } }): Promise<void> {
  const nomeCarro = params.nomeCarro.trim();
  const nome = params.nomeProprietario.trim();
  const whatsapp = params.whatsapp.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (!nomeCarro || !nome || whatsapp.length < 10 || whatsapp.length > 11) throw new Error("Preencha carro, cliente e WhatsApp válido.");
  const alterouTelefone = normalizarTelefone(original.whatsapp) !== whatsapp;
  const payload: Record<string, unknown> = { placa: nomeCarro.slice(0, 40), nome_proprietario: nome, whatsapp };
  if (params.servico) {
    if (!params.servico.nome.trim() || !Number.isFinite(params.servico.valorBase) || !Number.isFinite(params.servico.valorTotal) || params.servico.valorBase < 0 || params.servico.valorTotal < 0) throw new Error("Confira os serviços e valores informados.");
    Object.assign(payload, { servico_nome: params.servico.nome, servico_valor_base: params.servico.valorBase, servico_valor: params.servico.valorTotal, servico_lavagem_id: params.servico.servicoId });
  }
  if (alterouTelefone) {
    payload.cliente_veiculo_id = null;
    if ("cliente_id" in original) payload.cliente_id = null;
  }
  let query = getSupabase().from("fila_lavagem").update(payload)
    .eq("id", original.id).eq("whatsapp", original.whatsapp).eq("placa", original.placa).eq("nome_proprietario", original.nome_proprietario).eq("servico_nome", original.servico_nome).eq("servico_valor", original.servico_valor).in("status", ["aguardando", "em_andamento"]);
  if (params.servico) {
    query = query.eq("servico_valor_base", original.servico_valor_base ?? 0).eq("polimento", Boolean(original.polimento)).eq("servico_extra_valor", original.servico_extra_valor ?? 0);
    query = original.servico_extra_descricao == null ? query.is("servico_extra_descricao", null) : query.eq("servico_extra_descricao", original.servico_extra_descricao);
    query = original.servico_lavagem_id == null ? query.is("servico_lavagem_id", null) : query.eq("servico_lavagem_id", original.servico_lavagem_id);
  }
  const { data, error } = await query.select("id").maybeSingle();
  if (error) {
    if (params.servico && (error.code === "42703" || error.code === "PGRST204")) throw new Error("A migration 010 é necessária para editar os serviços deste atendimento.");
    throw error;
  }
  if (!data) throw new Error("O atendimento mudou ou foi finalizado. Atualize a fila antes de editar novamente.");
}

/** Finalizados só podem ser alterados pela transação financeira autenticada. */
export async function editarFilaFinalizada(original: FilaLavagemItem, params: { nomeCarro: string; nomeProprietario: string; whatsapp: string; servico?: { nome: string; valorBase: number; valorTotal: number; servicoId: string | null } }): Promise<void> {
  const { data: auth, error: erroAuth } = await getSupabase().auth.getUser();
  if (erroAuth || auth.user?.app_metadata?.financeiro !== true) throw new Error("Para editar finalizados, entre com uma conta financeira autorizada no Supabase.");
  if (!original.entrada_id) throw new Error("Este atendimento não possui entrada vinculada; não é possível editá-lo com segurança.");
  const telefone = params.whatsapp.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (!params.nomeCarro.trim() || !params.nomeProprietario.trim() || telefone.length < 10 || telefone.length > 11) throw new Error("Preencha carro, cliente e WhatsApp válido.");
  const servico = params.servico;
  const { error } = await getSupabase().rpc("editar_fila_finalizada", {
    p_original: original,
    p_novo: {
      carro: params.nomeCarro.trim(), nome: params.nomeProprietario.trim(), whatsapp: telefone,
      servico_nome: servico?.nome ?? original.servico_nome,
      servico_valor_base: servico?.valorBase ?? original.servico_valor_base ?? 0,
      servico_valor: servico?.valorTotal ?? original.servico_valor,
      servico_lavagem_id: servico ? servico.servicoId : original.servico_lavagem_id,
    },
  });
  if (error) {
    if (error.code === "PGRST202") throw new Error("A migration de edição de finalizados ainda não foi aplicada.");
    throw error;
  }
}

export async function upsertClienteVeiculo(params: {
  placa: string;
  nomeProprietario: string;
  whatsapp: string;
  servicoPreferidoId?: string | null;
}): Promise<ClienteVeiculo> {
  const placa = normalizarPlaca(params.placa);
  const nome = params.nomeProprietario.trim();
  const whatsapp = normalizarWhatsapp(params.whatsapp);

  if (placa.length < 7) throw new Error("Informe uma placa válida.");
  if (!nome) throw new Error("Informe o nome do proprietário.");
  if (whatsapp.length < 10) throw new Error("Informe um WhatsApp válido.");

  const existente = await buscarClientePorPlaca(placa);

  if (existente) {
    const { data, error } = await getSupabase()
      .from("clientes_veiculos")
      .update({
        nome_proprietario: nome,
        whatsapp,
        servico_preferido_id: params.servicoPreferidoId ?? existente.servico_preferido_id,
        visitas: Number(existente.visitas) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existente.id)
      .select()
      .single();

    if (error) throw error;
    return mapCliente(data);
  }

  const { data, error } = await getSupabase()
    .from("clientes_veiculos")
    .insert({
      placa,
      nome_proprietario: nome,
      whatsapp,
      servico_preferido_id: params.servicoPreferidoId ?? null,
      visitas: 1,
    })
    .select()
    .single();

  if (error) throw error;
  return mapCliente(data);
}

/** Monta o rótulo do serviço com polimento / extra (igual ao financeiro). */
export function montarDescricaoServicoFila(params: {
  servicoNome: string;
  polimento?: boolean;
  servicoExtraValor?: number;
  servicoExtraDescricao?: string;
}): string {
  const partes = [params.servicoNome.trim()];
  if (params.polimento) partes.push("Polimento");
  const extra = Math.max(0, params.servicoExtraValor ?? 0);
  if (extra > 0) {
    const label = params.servicoExtraDescricao?.trim() || "Serviço extra";
    partes.push(label);
  }
  return partes.join(" + ");
}

/** Preserva a diferença histórica, que pode incluir desconto, polimento e extra. */
export function calcularTotalAposTrocaServico(item: FilaLavagemItem, novaBase: number): number {
  return Math.round((novaBase + item.servico_valor - Number(item.servico_valor_base ?? 0)) * 100) / 100;
}

/** Adição em cadastro antigo: conserva descrição, preço histórico e extras sem inferir desconto. */
export function adicionarServicosAoHistorico(item: FilaLavagemItem, servicos: { nome: string; valor: number }[]) {
  if (!servicos.length || servicos.some((s) => !s.nome.trim() || !Number.isFinite(s.valor) || s.valor < 0)) throw new Error("Selecione serviços com valores válidos.");
  const adicional = servicos.reduce((soma, s) => soma + s.valor, 0);
  const baseOriginal = Number(item.servico_valor_base ?? 0);
  return {
    nome: [item.servico_nome, ...servicos.map((s) => s.nome)].join(" + "),
    valorBase: baseOriginal > 0 ? Math.round((baseOriginal + adicional) * 100) / 100 : baseOriginal,
    valorTotal: Math.round((item.servico_valor + adicional) * 100) / 100,
    servicoId: item.servico_lavagem_id,
  };
}

export async function adicionarNaFila(params: {
  /** Nome real do carro (ex.: Gol, Civic) — aparece na fila. */
  nomeCarro: string;
  nomeProprietario: string;
  whatsapp: string;
  servicoLavagemId?: string | null;
  /** Tipos de serviço (Hatch, SUV…) — vão para o relatório. */
  servicoNome: string;
  /** Valor do serviço cadastrado (sem polimento/extra). */
  servicoValorBase?: number;
  /** Valor total já calculado (serviço + polimento + extra − desconto). */
  servicoValor: number;
  polimento?: boolean;
  servicoExtraValor?: number;
  servicoExtraDescricao?: string;
}): Promise<FilaLavagemItem> {
  const nome = params.nomeProprietario.trim();
  const whatsapp = normalizarWhatsapp(params.whatsapp);
  const nomeCarro = params.nomeCarro.trim();

  if (!nome) throw new Error("Informe o nome do cliente.");
  if (whatsapp.length < 10) throw new Error("Informe um WhatsApp válido.");
  if (!nomeCarro) throw new Error("Informe o nome do carro.");
  if (!params.servicoNome.trim()) {
    throw new Error("Selecione ao menos um tipo de serviço.");
  }

  const agora = new Date().toISOString();
  const servicoNome = montarDescricaoServicoFila({
    servicoNome: params.servicoNome,
    polimento: params.polimento,
    servicoExtraValor: params.servicoExtraValor,
    servicoExtraDescricao: params.servicoExtraDescricao,
  });

  const extraValor = Math.max(0, params.servicoExtraValor ?? 0);
  const valorBase = Math.max(
    0,
    params.servicoValorBase ?? params.servicoValor - extraValor
  );

  // `placa` guarda o nome do carro para exibir na fila operacional
  const payloadBase = {
    cliente_veiculo_id: null as string | null,
    placa: nomeCarro.slice(0, 40),
    nome_proprietario: nome,
    whatsapp,
    servico_lavagem_id: params.servicoLavagemId || null,
    servico_nome: servicoNome,
    servico_valor: Math.max(0, params.servicoValor),
    status: "em_andamento" as const,
    iniciado_at: agora,
  };

  const payloadCompleto = {
    ...payloadBase,
    polimento: Boolean(params.polimento),
    servico_valor_base: valorBase,
    servico_extra_valor: extraValor,
    servico_extra_descricao:
      extraValor > 0 ? params.servicoExtraDescricao?.trim() || null : null,
  };

  // O cadastro de clientes é complementar à fila. Mantém o atendimento
  // funcionando em bancos que ainda não receberam a migration de `clientes`.
  let clienteId: string | null = null;
  try {
    const cliente = await salvarCliente({ nome, whatsapp });
    clienteId = cliente.id;
  } catch {
    // A inserção abaixo continua compatível com a estrutura anterior da fila.
  }

  let insertResult = await getSupabase()
    .from("fila_lavagem")
    .insert({
      ...payloadCompleto,
      ...(clienteId ? { cliente_id: clienteId } : {}),
    })
    .select()
    .single();

  if (insertResult.error) {
    insertResult = await getSupabase()
      .from("fila_lavagem")
      .insert(payloadBase)
      .select()
      .single();
  }

  if (insertResult.error) throw insertResult.error;
  return mapFila(insertResult.data);
}

/** Todos os atendimentos ainda ativos, inclusive de dias anteriores. */
export async function listarFilaAtiva(): Promise<FilaLavagemItem[]> {
  const resultado: FilaLavagemItem[] = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await getSupabase().from("fila_lavagem").select("*").in("status", ["aguardando", "em_andamento"])
      .order("created_at", { ascending: true }).order("id").range(inicio, inicio + 999);
    if (error) throw error;
    resultado.push(...(data ?? []).map(mapFila));
    if ((data?.length ?? 0) < 1000) return resultado;
  }
}

/** Histórico completo só para sessão financeira verificada; fila pública vê hoje. */
export async function listarFilaFinalizados(): Promise<FilaLavagemItem[]> {
  let financeiro = false;
  try {
    const { data: auth, error } = await getSupabase().auth.getUser();
    financeiro = !error && auth.user?.app_metadata?.financeiro === true;
  } catch {
    // Sem sessão verificada, mostrar apenas finalizados de hoje.
  }
  const inicioHoje = new Date();
  inicioHoje.setHours(0, 0, 0, 0);
  const resultado: FilaLavagemItem[] = [];
  for (let inicio = 0; ; inicio += 1000) {
    let query = getSupabase().from("fila_lavagem").select("*").eq("status", "finalizado");
    if (!financeiro) query = query.gte("finalizado_at", inicioHoje.toISOString());
    const { data, error } = await query.order("finalizado_at", { ascending: false }).order("id").range(inicio, inicio + 999);
    if (error) throw error;
    resultado.push(...(data ?? []).map(mapFila));
    if ((data?.length ?? 0) < 1000) return resultado;
  }
}

/** Abre a conversa no WhatsApp sem mensagem pré-preenchida. */
export function linkWhatsappCarroPronto(item: FilaLavagemItem): string {
  const digitos = normalizarWhatsapp(item.whatsapp);
  const telefone = digitos.startsWith("55") ? digitos : `55${digitos}`;
  return `https://wa.me/${telefone}`;
}

export async function atualizarStatusFila(
  id: string,
  status: FilaLavagemStatus
): Promise<FilaLavagemItem> {
  const payload: Record<string, unknown> = { status };

  if (status === "em_andamento") {
    payload.iniciado_at = new Date().toISOString();
  }
  if (status === "finalizado" || status === "cancelado") {
    payload.finalizado_at = new Date().toISOString();
  }

  const { data, error } = await getSupabase()
    .from("fila_lavagem")
    .update(payload)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return mapFila(data);
}

/**
 * Finaliza o carro na fila e lança a entrada no dia civil da compra
 * (data/hora do registro — sem precisar abrir caixa).
 */
export async function finalizarItemFila(id: string): Promise<{
  item: FilaLavagemItem;
  entrouNoRelatorio: boolean;
}> {
  await validarConfiguracaoCofre();
  if (COFRE_HABILITADO) {
    const cliente = await obterClienteFilaAutenticado();
    const { error } = await cliente.rpc("finalizar_fila_com_entrada", { p_fila_id: id });
    if (error) {
      if (error.code === "PGRST202") throw new Error("A migration de finalização segura da fila ainda não foi aplicada.");
      throw error;
    }
    const { data, error: erroBusca } = await getSupabase().from("fila_lavagem").select("*").eq("id", id).single();
    if (erroBusca) throw erroBusca;
    return { item: mapFila(data), entrouNoRelatorio: true };
  }
  const { data: atual, error: erroBusca } = await getSupabase()
    .from("fila_lavagem")
    .select("*")
    .eq("id", id)
    .single();

  if (erroBusca) throw erroBusca;

  const itemAtual = mapFila(atual);

  if (itemAtual.status === "finalizado") {
    return {
      item: itemAtual,
      entrouNoRelatorio: Boolean(itemAtual.entrada_id),
    };
  }

  const item = await atualizarStatusFila(id, "finalizado");

  if (itemAtual.entrada_id) {
    return { item, entrouNoRelatorio: true };
  }

  const { dataCivilLocal, obterOuCriarDiaPorData } = await import(
    "@/services/dias.service"
  );
  const { criarEntrada } = await import("@/services/entradas.service");

  // Usa a data em que o protocolo entrou na fila (dia da compra)
  const dataCompra = dataCivilLocal(new Date(itemAtual.created_at));
  const dia = await obterOuCriarDiaPorData(dataCompra);

  const temPolimento =
    Boolean(itemAtual.polimento) ||
    itemAtual.servico_nome.toLowerCase().includes("polimento");

  const entrada = await criarEntrada({
    diaId: dia.id,
    tipo: "lavagem",
    polimento: temPolimento,
    // Relatório mostra só o tipo de serviço (Hatch, SUV…), sem o nome do carro
    placa: undefined,
    modelo: undefined,
    descricao: `Fila · ${item.nome_proprietario}`,
    servicoLavagemId: item.servico_lavagem_id ?? undefined,
    nomeServico: item.servico_nome,
    valorFixo: item.servico_valor,
  });

  const { error: erroLink } = await getSupabase()
    .from("fila_lavagem")
    .update({ entrada_id: entrada.id })
    .eq("id", id);

  // Coluna entrada_id é opcional até rodar a migration 010
  if (erroLink && !String(erroLink.message).includes("entrada_id")) {
    throw erroLink;
  }

  return { item, entrouNoRelatorio: true };
}

/**
 * Remove um carro finalizado da fila.
 * Se estiver ligado a uma entrada do caixa, remove do relatório também.
 */
export async function excluirItemFilaFinalizado(id: string): Promise<void> {
  const { data: atual, error: erroBusca } = await getSupabase()
    .from("fila_lavagem")
    .select("*")
    .eq("id", id)
    .single();

  if (erroBusca) throw erroBusca;

  const item = mapFila(atual);
  if (item.status !== "finalizado") {
    throw new Error("Só é possível excluir carros finalizados.");
  }

  if (item.entrada_id) {
    const { excluirEntrada } = await import("@/services/entradas.service");
    try {
      await excluirEntrada(item.entrada_id);
    } catch {
      // Continua excluindo da fila mesmo se a entrada já não existir
    }
  } else {
    // Fallback: remove entrada do dia da compra pela placa + descrição da fila
    try {
      const { dataCivilLocal, buscarDiaPorData } = await import(
        "@/services/dias.service"
      );
      const dataCompra = dataCivilLocal(new Date(item.created_at));
      const dia = await buscarDiaPorData(dataCompra);
      if (dia) {
        const { data: entradas } = await getSupabase()
          .from("entradas")
          .select("id, placa, descricao")
          .eq("dia_id", dia.id)
          .eq("placa", item.placa)
          .eq("tipo", "lavagem");

        const candidata = (entradas ?? []).find(
          (e) =>
            String(e.descricao ?? "").includes("Fila ·") &&
            String(e.descricao ?? "").includes(item.nome_proprietario)
        );
        if (candidata?.id) {
          const { excluirEntrada } = await import("@/services/entradas.service");
          await excluirEntrada(candidata.id);
        }
      }
    } catch {
      // ignore
    }
  }

  const { error } = await getSupabase()
    .from("fila_lavagem")
    .delete()
    .eq("id", id);

  if (error) throw error;
}
