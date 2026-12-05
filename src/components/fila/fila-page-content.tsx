"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Car,
  CheckCircle2,
  Clock3,
  Loader2,
  MessageCircle,
  Phone,
  Plus,
  Trash2,
  User,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { LiveClock } from "@/components/layout/live-clock";
import {
  formatCurrency,
  formatDate,
  formatTime,
  maskCurrencyInput,
  parseCurrencyInput,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { calcularValorLavagem } from "@/services/entradas.service";
import { buscarPrecosLavagem } from "@/services/precos.service";
import { listarServicosLavagem } from "@/services/servicos-lavagem.service";
import { normalizarTelefone } from "@/services/clientes.service";
import {
  adicionarNaFila,
  adicionarServicosAoHistorico,
  servicoLegadoPodeSerIgual,
  calcularTotalAposTrocaServico,
  editarDadosFila,
  editarFilaFinalizada,
  finalizarItemFila,
  excluirItemFilaFinalizado,
  atualizarStatusFila,
  formatarWhatsappInput,
  linkWhatsappCarroPronto,
  listarFilaAtiva,
  listarFilaFinalizados,
  MODELO_FILA_LABELS,
  MODELO_FILA_OPCOES,
  type ModeloFila,
} from "@/services/fila.service";
import type { FilaLavagemItem, ServicoLavagem } from "@/types";

type AbaFila = "lavando" | "finalizados";

function mensagemDoErro(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;

  if (typeof error === "object" && error !== null && "message" in error) {
    const mensagem = (error as { message?: unknown }).message;
    if (typeof mensagem === "string" && mensagem.trim()) return mensagem;
  }

  return fallback;
}

function encontrarServicoPorModelo(
  lista: ServicoLavagem[],
  modelo: ModeloFila
): ServicoLavagem | null {
  const aliases: Record<ModeloFila, string[]> = {
    hatch: ["hatch"],
    sedan: ["sedan"],
    suv: ["suv"],
    camionete_dupla: ["caminhonete (cd)", "camionete (cd)", "cabine dupla"],
    camionete: [
      "camionete",
      "caminhonete",
      "caminhonete (cs)",
      "strada",
      "saveiro",
      "cabine simples",
      "pickup",
    ],
  };
  const termos = aliases[modelo];
  return (
    lista.find((s) => {
      const nome = s.nome.toLowerCase();
      if (modelo === "camionete" && (nome.includes("cabine dupla") || nome.includes("(cd)"))) return false;
      return termos.some((t) => nome.includes(t));
    }) ?? null
  );
}

function isServicoDeModelo(servico: ServicoLavagem): boolean {
  return MODELO_FILA_OPCOES.some((op) =>
    Boolean(encontrarServicoPorModelo([servico], op.value))
  );
}

export function FilaPageContent() {
  const [servicos, setServicos] = useState<ServicoLavagem[]>([]);
  const [precoPolimento, setPrecoPolimento] = useState(10);
  const [precosModelo, setPrecosModelo] = useState<Record<ModeloFila, number>>({
    hatch: 55,
    sedan: 55,
    suv: 70,
    camionete: 60,
    camionete_dupla: 80,
  });
  const [filaAtiva, setFilaAtiva] = useState<FilaLavagemItem[]>([]);
  const [finalizados, setFinalizados] = useState<FilaLavagemItem[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [aba, setAba] = useState<AbaFila>("lavando");
  const [mostrarCadastro, setMostrarCadastro] = useState(false);
  const [editando, setEditando] = useState<FilaLavagemItem | null>(null);
  const [editCarro, setEditCarro] = useState("");
  const [editNome, setEditNome] = useState("");
  const [editWhats, setEditWhats] = useState("");
  const [editServicos, setEditServicos] = useState<string[]>([]);
  const [editServicosOriginais, setEditServicosOriginais] = useState<string[]>([]);
  const [editSufixos, setEditSufixos] = useState<string[]>([]);
  const [editServicosErro, setEditServicosErro] = useState<string | null>(null);
  const [editNovosLegados, setEditNovosLegados] = useState<string[]>([]);

  /** Tipos Hatch/Sedan/SUV/Caminhonete (CS) selecionados */
  const [modelosSelecionados, setModelosSelecionados] = useState<ModeloFila[]>(
    []
  );
  /** Serviços adicionais cadastrados (além de hatch/suv…) */
  const [servicoExtraIds, setServicoExtraIds] = useState<string[]>([]);
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [nomeCarro, setNomeCarro] = useState("");
  const [polimento, setPolimento] = useState(false);
  const [servicoExtraInput, setServicoExtraInput] = useState("");
  const [descricaoExtra, setDescricaoExtra] = useState("");

  const servicosAdicionais = useMemo(
    () => servicos.filter((s) => !isServicoDeModelo(s)),
    [servicos]
  );

  const servicosAdicionaisSelecionados = useMemo(
    () => servicosAdicionais.filter((s) => servicoExtraIds.includes(s.id)),
    [servicosAdicionais, servicoExtraIds]
  );

  const valorModelos = useMemo(() => {
    return modelosSelecionados.reduce((sum, modelo) => {
      const match = encontrarServicoPorModelo(servicos, modelo);
      return sum + (modelo === "camionete" || modelo === "camionete_dupla" ? precosModelo[modelo] : match ? Number(match.valor) : precosModelo[modelo] ?? 0);
    }, 0);
  }, [modelosSelecionados, servicos, precosModelo]);

  const valorAdicionais = useMemo(
    () =>
      servicosAdicionaisSelecionados.reduce(
        (sum, s) => sum + Number(s.valor),
        0
      ),
    [servicosAdicionaisSelecionados]
  );

  const valorBaseServicos = valorModelos + valorAdicionais;

  const nomesServicos = useMemo(() => {
    const partes = [
      ...modelosSelecionados.map((m) => MODELO_FILA_LABELS[m]),
      ...servicosAdicionaisSelecionados.map((s) => s.nome),
    ];
    return partes.join(" + ") || "—";
  }, [modelosSelecionados, servicosAdicionaisSelecionados]);

  const servicoLavagemIdPrincipal = useMemo(() => {
    for (const modelo of modelosSelecionados) {
      const match = encontrarServicoPorModelo(servicos, modelo);
      if (match) return match.id;
    }
    return servicosAdicionaisSelecionados[0]?.id ?? null;
  }, [modelosSelecionados, servicos, servicosAdicionaisSelecionados]);

  const alternarModelo = (modelo: ModeloFila) => {
    setModelosSelecionados((atual) =>
      atual.includes(modelo)
        ? atual.filter((m) => m !== modelo)
        : [...atual, modelo]
    );
  };

  const alternarServicoExtra = (id: string) => {
    setServicoExtraIds((atual) =>
      atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]
    );
  };

  const servicoExtra = parseCurrencyInput(servicoExtraInput);

  const { total: valorTotal } = useMemo(() => {
    if (modelosSelecionados.length === 0 && valorAdicionais === 0) {
      return { base: 0, total: 0, extra: 0 };
    }
    return calcularValorLavagem(
      valorBaseServicos,
      polimento,
      precoPolimento,
      0,
      servicoExtra
    );
  }, [
    modelosSelecionados.length,
    valorAdicionais,
    valorBaseServicos,
    polimento,
    precoPolimento,
    servicoExtra,
  ]);

  const carregarListas = useCallback(async () => {
    const [listaAtiva, listaFinalizados] = await Promise.all([
      listarFilaAtiva(),
      listarFilaFinalizados(),
    ]);
    setFilaAtiva(listaAtiva);
    setFinalizados(listaFinalizados);
  }, []);

  const carregarBase = useCallback(async () => {
    setCarregando(true);
    try {
      const [listaServicos, precos] = await Promise.all([
        listarServicosLavagem(true),
        buscarPrecosLavagem(),
        carregarListas(),
      ]);
      setServicos(listaServicos);
      setPrecoPolimento(precos.polimento);
      setPrecosModelo({
        hatch: Number(precos.hatch) || 55,
        sedan: Number(precos.sedan) || 55,
        suv: Number(precos.suv) || 70,
        camionete: 60,
        camionete_dupla: 80,
      });
    } catch (err) {
      const msg = mensagemDoErro(err, "Erro ao carregar a fila.");
      toast.error(
        msg.includes("schema cache") || msg.includes("Could not find")
          ? "Tabelas da fila ainda não existem. Rode a migration 009 no Supabase."
          : msg
      );
    } finally {
      setCarregando(false);
    }
  }, [carregarListas]);

  useEffect(() => {
    void carregarBase();
  }, [carregarBase]);

  const limparFormulario = () => {
    setModelosSelecionados([]);
    setServicoExtraIds([]);
    setNome("");
    setWhatsapp("");
    setNomeCarro("");
    setPolimento(false);
    setServicoExtraInput("");
    setDescricaoExtra("");
  };

  const abrirEdicao = (item: FilaLavagemItem) => {
    setEditNovosLegados([]);
    setEditando(item);
    setEditCarro(item.placa);
    setEditNome(item.nome_proprietario);
    setEditWhats(formatarWhatsappInput(normalizarTelefone(item.whatsapp)));
    const partes = item.servico_nome.split(" + ");
    const sufixos: string[] = [];
    if (Number(item.servico_extra_valor) > 0) {
      const extra = item.servico_extra_descricao?.trim() || "Serviço extra";
      if (partes.at(-1) === extra) sufixos.unshift(partes.pop()!);
      else { setEditServicosErro("Não foi possível identificar o serviço extra original com segurança."); setEditServicos([]); setEditServicosOriginais([]); setEditSufixos([]); return; }
    }
    if (item.polimento) {
      if (partes.at(-1) === "Polimento") sufixos.unshift(partes.pop()!);
      else { setEditServicosErro("Não foi possível identificar o polimento original com segurança."); setEditServicos([]); setEditServicosOriginais([]); setEditSufixos([]); return; }
    }
    const encontrados: string[] = [];
    for (const parte of partes) {
      const modelo = MODELO_FILA_OPCOES.find((op) => op.label === parte);
      const candidatos = servicosAdicionais.filter((s) => s.nome === parte);
      const adicional = candidatos[0];
      if (candidatos.length > 1 || modelo && adicional || !modelo && !adicional) { setEditServicosErro("Há serviços antigos ou duplicados que não podem ser identificados com segurança. Os demais dados ainda podem ser editados."); setEditServicos([]); setEditServicosOriginais([]); setEditSufixos([]); return; }
      const chave = modelo ? `m:${modelo.value}` : `s:${adicional!.id}`;
      if (encontrados.includes(chave)) { setEditServicosErro("Há serviços repetidos que não podem ser identificados com segurança."); setEditServicos([]); setEditServicosOriginais([]); setEditSufixos([]); return; }
      encontrados.push(chave);
    }
    if (!encontrados.length || (Number(item.servico_valor_base) === 0 && item.servico_valor > 0)) { setEditServicosErro("O preço base original não está disponível. Os demais dados ainda podem ser editados."); setEditServicos([]); setEditServicosOriginais([]); setEditSufixos([]); return; }
    setEditServicosErro(null);
    setEditServicos(encontrados);
    setEditServicosOriginais(encontrados);
    setEditSufixos(sufixos);
  };

  const opcoesEdicao = [
    ...MODELO_FILA_OPCOES.map((op) => ({ chave: `m:${op.value}`, nome: op.label, valor: op.value === "camionete" || op.value === "camionete_dupla" ? precosModelo[op.value] : Number(encontrarServicoPorModelo(servicos, op.value)?.valor ?? precosModelo[op.value]), id: encontrarServicoPorModelo(servicos, op.value)?.id ?? null })),
    ...servicosAdicionais.filter((s) => servicosAdicionais.filter((outro) => outro.nome === s.nome).length === 1).map((s) => ({ chave: `s:${s.id}`, nome: s.nome, valor: Number(s.valor), id: s.id })),
  ];
  const editServicosMudaram = editServicos.length !== editServicosOriginais.length || editServicos.some((id) => !editServicosOriginais.includes(id));
  const editSomenteAdicao = editServicosMudaram && editServicosOriginais.every((id) => editServicos.includes(id));
  const editServicosAdicionados = opcoesEdicao.filter((op) => editServicos.includes(op.chave) && !editServicosOriginais.includes(op.chave));
  const editBase = opcoesEdicao.filter((op) => editServicos.includes(op.chave)).reduce((soma, op) => soma + op.valor, 0);
  const editTotal = editando ? editSomenteAdicao ? adicionarServicosAoHistorico(editando, editServicosAdicionados).valorTotal : calcularTotalAposTrocaServico(editando, editBase) : 0;
  const opcoesNovasLegado = opcoesEdicao.filter((op) => !editando || !servicoLegadoPodeSerIgual(editando.servico_nome, op));
  const editAdicoesLegadas = opcoesNovasLegado.filter((op) => editNovosLegados.includes(op.chave));
  const editTotalLegado = editando ? Math.round((editando.servico_valor + editAdicoesLegadas.reduce((soma, op) => soma + op.valor, 0)) * 100) / 100 : 0;

  const salvarEdicao = async () => {
    if (!editando) return;
    setSalvando(true);
    try {
      let servico: { nome: string; valorBase: number; valorTotal: number; servicoId: string | null } | undefined;
      if (editServicosErro && editAdicoesLegadas.length) {
        servico = adicionarServicosAoHistorico(editando, editAdicoesLegadas);
      } else if (editServicosMudaram) {
        if (editServicosErro || !editServicos.length || editTotal < 0) throw new Error("Selecione serviços válidos e confira o valor total.");
        if (editSomenteAdicao) {
          servico = adicionarServicosAoHistorico(editando, editServicosAdicionados);
        } else {
          const selecionados = opcoesEdicao.filter((op) => editServicos.includes(op.chave));
          servico = { nome: [...selecionados.map((op) => op.nome), ...editSufixos].join(" + "), valorBase: editBase, valorTotal: editTotal, servicoId: selecionados[0]?.id ?? null };
        }
      }
      const dados = { nomeCarro: editCarro, nomeProprietario: editNome, whatsapp: editWhats, servico };
      if (editando.status === "finalizado") await editarFilaFinalizada(editando, dados);
      else await editarDadosFila(editando, dados);
      setEditando(null);
      await carregarListas();
      toast.success("Dados atualizados.");
    } catch (err) {
      toast.error(mensagemDoErro(err, "Não foi possível editar."));
    } finally {
      setSalvando(false);
    }
  };

  const handleSubmit = async () => {
    if (modelosSelecionados.length === 0 && servicosAdicionaisSelecionados.length === 0) {
      toast.error("Selecione ao menos um tipo de serviço (Hatch, Sedan…).");
      return;
    }
    if (!nome.trim()) {
      toast.error("Informe o nome do cliente.");
      return;
    }
    if (whatsapp.replace(/\D/g, "").length < 10) {
      toast.error("Informe um WhatsApp válido.");
      return;
    }
    if (!nomeCarro.trim()) {
      toast.error("Informe o nome do carro.");
      return;
    }
    if (servicoExtra > 0 && !descricaoExtra.trim()) {
      toast.error("Descreva o serviço extra.");
      return;
    }

    setSalvando(true);
    try {
      await adicionarNaFila({
        nomeCarro,
        nomeProprietario: nome,
        whatsapp,
        servicoLavagemId: servicoLavagemIdPrincipal,
        servicoNome: nomesServicos,
        servicoValorBase: valorBaseServicos,
        servicoValor: valorTotal,
        polimento,
        servicoExtraValor: servicoExtra > 0 ? servicoExtra : undefined,
        servicoExtraDescricao:
          servicoExtra > 0 ? descricaoExtra.trim() : undefined,
      });
      toast.success("Carro cadastrado e em lavagem!");
      limparFormulario();
      setMostrarCadastro(false);
      setAba("lavando");
      await carregarListas();
    } catch (err) {
      toast.error(mensagemDoErro(err, "Erro ao adicionar na fila."));
    } finally {
      setSalvando(false);
    }
  };

  const handleFinalizar = async (id: string) => {
    try {
      const { entrouNoRelatorio } = await finalizarItemFila(id);
      await carregarListas();
      setAba("finalizados");
      if (entrouNoRelatorio) {
        toast.success(
          "Lavagem finalizada e lançada no relatório do dia da compra."
        );
      } else {
        toast.success("Lavagem finalizada na fila.");
      }
    } catch (err) {
      toast.error(mensagemDoErro(err, "Não foi possível finalizar."));
    }
  };

  const handleCancelar = async (id: string) => {
    try {
      await atualizarStatusFila(id, "cancelado");
      await carregarListas();
      toast.success("Item cancelado.");
    } catch {
      toast.error("Não foi possível cancelar.");
    }
  };

  const handleExcluirFinalizado = async (id: string) => {
    const ok = window.confirm(
      "Excluir este carro finalizado? Se já entrou no relatório do dia, também será removido de lá."
    );
    if (!ok) return;

    try {
      await excluirItemFilaFinalizado(id);
      await carregarListas();
      toast.success("Carro excluído.");
    } catch {
      toast.error("Não foi possível excluir.");
    }
  };

  if (carregando) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-zinc-500">
        <Loader2 className="h-5 w-5 animate-spin" />
        Carregando fila...
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-lg space-y-5 pb-8 md:max-w-3xl">
      <div className="flex items-center justify-center rounded-2xl border border-amber-400/20 bg-amber-400/[0.07] px-4 py-3 sm:justify-start">
        <LiveClock />
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1 text-center sm:text-left">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-400/80">
            Atendimento
          </p>
          <h1 className="text-display text-3xl font-bold text-white">
            Fila de <span className="text-amber-400">Lavagem</span>
          </h1>
          <p className="text-sm text-zinc-400">
            Veja os carros em lavagem, finalize e avise o cliente no WhatsApp.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => setMostrarCadastro(true)}
          className="h-12 shrink-0 rounded-xl bg-amber-400 px-5 text-base font-bold text-black hover:bg-amber-300"
        >
          <Plus className="mr-1.5 h-5 w-5" />
          Cadastrar carro
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.06] bg-zinc-900/80 p-1">
        <button
          type="button"
          onClick={() => setAba("lavando")}
          className={cn(
            "rounded-lg px-3 py-2.5 text-sm font-bold transition-colors",
            aba === "lavando"
              ? "bg-amber-400 text-black"
              : "text-zinc-400 hover:text-zinc-200"
          )}
        >
          Lavando ({filaAtiva.length})
        </button>
        <button
          type="button"
          onClick={() => setAba("finalizados")}
          className={cn(
            "rounded-lg px-3 py-2.5 text-sm font-bold transition-colors",
            aba === "finalizados"
              ? "bg-amber-400 text-black"
              : "text-zinc-400 hover:text-zinc-200"
          )}
        >
          Finalizados ({finalizados.length})
        </button>
      </div>

      {aba === "lavando" ? (
        <div className="space-y-3">
          {filaAtiva.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 py-12 text-center text-sm text-zinc-600">
              Nenhum carro lavando agora.
              <br />
              Toque em <span className="text-zinc-400">Cadastrar carro</span>{" "}
              para começar.
            </div>
          ) : (
            filaAtiva.map((item, index) => (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.03 }}
                className="rounded-2xl border border-white/[0.06] bg-zinc-900/70 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-bold text-white">{item.placa}</p>
                    <p className="truncate text-sm text-zinc-300">
                      {item.nome_proprietario}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {item.servico_nome} · {formatCurrency(item.servico_valor)}{" "}
                      · {formatTime(item.iniciado_at ?? item.created_at)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-400">
                    Lavando
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => abrirEdicao(item)} className="rounded-xl bg-zinc-700 px-4 py-3 text-sm font-bold text-white">Editar dados</button>
                  <button
                    type="button"
                    onClick={() => void handleFinalizar(item.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-white sm:flex-none"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Finalizar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCancelar(item.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/10 px-3 py-3 text-xs font-bold text-rose-300"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancelar
                  </button>
                </div>
              </motion.div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {finalizados.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 py-12 text-center text-sm text-zinc-600">
              Nenhum carro finalizado.
            </div>
          ) : (
            finalizados.map((item, index) => (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.03 }}
                className="rounded-2xl border border-white/[0.06] bg-zinc-900/70 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-bold text-white">{item.placa}</p>
                    <p className="truncate text-sm text-zinc-300">
                      {item.nome_proprietario}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {item.servico_nome} · finalizado em{" "}
                      {formatDate(item.finalizado_at ?? item.created_at)} às {formatTime(item.finalizado_at ?? item.created_at)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-400">
                    Pronto
                  </span>
                </div>

                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <button type="button" onClick={() => abrirEdicao(item)} className="rounded-xl bg-zinc-700 px-4 py-3 text-sm font-bold text-white">Editar dados</button>
                  <a
                    href={linkWhatsappCarroPronto(item)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-3 text-sm font-bold text-white hover:bg-[#1ebe57]"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Abrir WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleExcluirFinalizado(item.id)}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500/15 px-4 py-3 text-sm font-bold text-rose-300 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-4 w-4" />
                    Excluir
                  </button>
                </div>
              </motion.div>
            ))
          )}
        </div>
      )}

      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-zinc-600">
        <Clock3 className="h-3.5 w-3.5" />
        Só cadastro e fila · painel financeiro em outra rota
      </p>

      <AnimatePresence>
        {editando && (
          <motion.div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onClick={() => setEditando(null)}>
            <div role="dialog" aria-modal="true" aria-label="Editar dados do carro" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-3xl bg-zinc-950 p-5 sm:rounded-3xl">
              <h2 className="text-lg font-bold text-white">Editar dados do carro</h2>
              {editando.status === "finalizado" && <p className="text-xs text-amber-300">Finalizados exigem conta financeira autorizada no Supabase e entrada vinculada. Valores de dias anteriores não podem ser alterados sem reconciliar o caixa.</p>}
              <label className="block text-sm text-zinc-400">Nome do carro<input value={editCarro} onChange={(e) => setEditCarro(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-white" /></label>
              <label className="block text-sm text-zinc-400">Nome do cliente<input value={editNome} onChange={(e) => setEditNome(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-white" /></label>
              <label className="block text-sm text-zinc-400">WhatsApp<input value={editWhats} onChange={(e) => setEditWhats(formatarWhatsappInput(e.target.value))} type="tel" className="mt-1 h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-white" /></label>
              <div className="space-y-2">
                <p className="text-sm text-zinc-300">Serviços</p>
                {editServicosErro ? <>
                  <p role="alert" className="text-sm text-amber-300">{editServicosErro}</p>
                  <p className="text-xs text-zinc-400">Você pode adicionar serviços sem alterar o histórico. Opções que parecem já registradas ficam ocultas para evitar cobrança duplicada. Remover ou substituir itens antigos exige conferir os valores originais; após adicionar, este atendimento continua no modo de histórico.</p>
                  <p className="text-sm text-zinc-300">Atualmente: {editando.servico_nome} · {formatCurrency(editando.servico_valor)}</p>
                  <div className="grid grid-cols-2 gap-2">{opcoesNovasLegado.map((op) => <button key={op.chave} type="button" aria-pressed={editNovosLegados.includes(op.chave)} onClick={() => setEditNovosLegados((atual) => atual.includes(op.chave) ? atual.filter((id) => id !== op.chave) : [...atual, op.chave])} className={cn("rounded-xl border-2 p-3 text-left text-sm", editNovosLegados.includes(op.chave) ? "border-amber-400 text-amber-300" : "border-zinc-800 text-white")}><span className="block font-semibold">{op.nome}</span><span className="text-xs text-zinc-400">+ {formatCurrency(op.valor)}</span></button>)}</div>
                  <p className="text-sm text-zinc-300">Novo total: <strong className="text-amber-300">{formatCurrency(editTotalLegado)}</strong></p>
                </> : <>
                  <p className="text-xs text-zinc-400">Ao adicionar, o preço original é mantido e o novo serviço é somado. Ao remover ou substituir, a seleção passa a usar os preços atuais. Polimento, extra e ajuste/desconto anterior serão preservados. Após adicionar, itens com extra ou polimento poderão ficar no modo de histórico.</p>
                  <div className="grid grid-cols-2 gap-2">{opcoesEdicao.map((op) => <button key={op.chave} type="button" aria-pressed={editServicos.includes(op.chave)} onClick={() => setEditServicos((atual) => atual.includes(op.chave) ? atual.filter((id) => id !== op.chave) : [...atual, op.chave])} className={cn("rounded-xl border-2 p-3 text-left text-sm", editServicos.includes(op.chave) ? "border-amber-400 text-amber-300" : "border-zinc-800 text-white")}><span className="block font-semibold">{op.nome}</span><span className="text-xs text-zinc-400">{formatCurrency(op.valor)}</span></button>)}</div>
                  <p className="text-sm text-zinc-300">Total {editServicosMudaram ? "após alteração" : "original"}: <strong className="text-amber-300">{formatCurrency(editServicosMudaram ? editTotal : editando.servico_valor)}</strong></p>
                  {editServicosMudaram && editTotal < 0 && <p role="alert" className="text-sm text-rose-300">O ajuste anterior deixaria o total negativo. Escolha outros serviços.</p>}
                </>}
              </div>
              <div className="flex gap-2"><Button type="button" onClick={() => setEditando(null)} variant="outline">Cancelar</Button><Button type="button" disabled={salvando} onClick={() => void salvarEdicao()}>{salvando ? "Salvando..." : "Salvar"}</Button></div>
            </div>
          </motion.div>
        )}
        {mostrarCadastro && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
            onClick={() => setMostrarCadastro(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ type: "spring", damping: 26, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-white/[0.08] bg-zinc-950 p-5 sm:rounded-3xl sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white">
                    Cadastrar carro
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Serviço + dados do cliente · nome do carro na fila
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMostrarCadastro(false)}
                  className="rounded-full bg-white/[0.06] p-2 text-zinc-400 hover:text-white"
                  aria-label="Fechar"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-zinc-400">
                    Tipo de serviço{" "}
                    <span className="font-normal text-zinc-500">
                      (pode marcar mais de um)
                    </span>
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    {MODELO_FILA_OPCOES.map((op) => {
                      const ativo = modelosSelecionados.includes(op.value);
                      const preco =
                        (op.value === "camionete" || op.value === "camionete_dupla" ? undefined : encontrarServicoPorModelo(servicos, op.value)?.valor) ??
                        precosModelo[op.value];
                      return (
                        <button
                          key={op.value}
                          type="button"
                          onClick={() => alternarModelo(op.value)}
                          className={cn(
                            "flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border-2 px-3 py-3 transition-all",
                            ativo
                              ? "border-amber-400 bg-amber-400/10"
                              : "border-zinc-800 bg-zinc-900"
                          )}
                        >
                          <span
                            className={cn(
                              "text-sm font-bold",
                              ativo ? "text-amber-300" : "text-white"
                            )}
                          >
                            {op.label}
                          </span>
                          <span className="text-xs font-semibold text-zinc-500">
                            {formatCurrency(preco)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {servicosAdicionais.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-zinc-400">
                      Serviços adicionais{" "}
                      <span className="font-normal text-zinc-500">
                        (opcional)
                      </span>
                    </Label>
                    <div className="space-y-2">
                      {servicosAdicionais.map((servico) => {
                        const ativo = servicoExtraIds.includes(servico.id);
                        return (
                          <button
                            key={servico.id}
                            type="button"
                            onClick={() => alternarServicoExtra(servico.id)}
                            className={cn(
                              "flex min-h-12 w-full items-center justify-between rounded-xl border-2 px-4 py-3 transition-all",
                              ativo
                                ? "border-amber-400 bg-amber-400/10"
                                : "border-zinc-800 bg-zinc-900"
                            )}
                          >
                            <span
                              className={cn(
                                "font-semibold",
                                ativo ? "text-amber-300" : "text-white"
                              )}
                            >
                              {servico.nome}
                            </span>
                            <span className="text-sm font-bold text-zinc-400">
                              {formatCurrency(servico.valor)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Label className="text-zinc-400">Deseja polimento?</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: false, label: "Não" },
                      {
                        value: true,
                        label: `Sim (+${formatCurrency(precoPolimento)})`,
                      },
                    ].map((opt) => (
                      <button
                        key={String(opt.value)}
                        type="button"
                        onClick={() => setPolimento(opt.value)}
                        className={cn(
                          "min-h-12 rounded-xl border-2 py-3 text-sm font-bold transition-all",
                          polimento === opt.value
                            ? "border-amber-400 bg-amber-400/10 text-amber-300"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400"
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                  <p className="text-sm font-semibold text-zinc-300">
                    Serviço extra{" "}
                    <span className="font-normal text-zinc-500">(opcional)</span>
                  </p>
                  <div className="space-y-2">
                    <Label htmlFor="fila-extra-valor" className="text-zinc-400">
                      Valor do extra
                    </Label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-base font-bold text-amber-400">
                        R$
                      </span>
                      <input
                        id="fila-extra-valor"
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={servicoExtraInput}
                        onChange={(e) =>
                          setServicoExtraInput(maskCurrencyInput(e.target.value))
                        }
                        className="h-12 w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-12 pr-4 text-center text-base font-bold text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="fila-extra-desc" className="text-zinc-400">
                      O que foi o serviço extra?
                    </Label>
                    <input
                      id="fila-extra-desc"
                      type="text"
                      placeholder="Ex: Engraxamento, limpeza de motor..."
                      value={descricaoExtra}
                      onChange={(e) => setDescricaoExtra(e.target.value)}
                      className="h-12 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 text-center text-base text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="nome-fila" className="text-zinc-400">
                    Nome do cliente
                  </Label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                    <input
                      id="nome-fila"
                      type="text"
                      placeholder="Nome completo"
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      className="h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 pl-10 pr-4 text-base text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="whats-fila" className="text-zinc-400">
                    Número do cliente (WhatsApp)
                  </Label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                    <input
                      id="whats-fila"
                      type="tel"
                      inputMode="numeric"
                      placeholder="(00) 00000-0000"
                      value={whatsapp}
                      onChange={(e) =>
                        setWhatsapp(formatarWhatsappInput(e.target.value))
                      }
                      className="h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 pl-10 pr-4 text-base text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="carro-fila" className="text-zinc-400">
                    Nome do carro
                  </Label>
                  <div className="relative">
                    <Car className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                    <input
                      id="carro-fila"
                      type="text"
                      placeholder="Ex: Gol, Onix, Civic, Hilux"
                      value={nomeCarro}
                      onChange={(e) => setNomeCarro(e.target.value)}
                      className="h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 pl-10 pr-4 text-base text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-amber-400/20 bg-amber-400/10 p-4 text-center">
                  <p className="text-sm text-zinc-400">Total do serviço</p>
                  <p className="mt-1 text-2xl font-bold text-amber-300">
                    {formatCurrency(valorTotal)}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {nomesServicos}
                    {polimento ? " + Polimento" : ""}
                    {servicoExtra > 0
                      ? ` + Extra ${formatCurrency(servicoExtra)}`
                      : ""}
                  </p>
                </div>

                <Button
                  type="button"
                  onClick={handleSubmit}
                  disabled={
                    salvando ||
                    (modelosSelecionados.length === 0 &&
                      servicosAdicionaisSelecionados.length === 0)
                  }
                  className="h-12 w-full rounded-xl bg-amber-400 text-base font-bold text-black hover:bg-amber-300"
                >
                  {salvando ? "Salvando..." : "Confirmar na fila"}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
