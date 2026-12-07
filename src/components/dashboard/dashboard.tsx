"use client";

import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/layout/header";
import { QuickActions } from "@/components/dashboard/quick-actions";
import { MetricCards } from "@/components/dashboard/metric-cards";
import { RecentMovements } from "@/components/dashboard/recent-movements";
import { DashboardCharts } from "@/components/dashboard/dashboard-charts";
import { obterOuCriarDiaPorData } from "@/services/dias.service";
import { buscarHistoricoCofre, buscarResumoCofre, COFRE_HABILITADO, editarUltimoDepositoCofre, transferirParaCofre, type ResumoCofre, type TransferenciaCofre } from "@/services/cofre.service";
import {
  buscarEntradasDoDia,
  buscarEntradasRecentes,
  totalEntradasDoDia,
} from "@/services/entradas.service";
import {
  buscarSaidasDoDia,
  buscarSaidasRecentes,
  totalSaidasDoDia,
} from "@/services/saidas.service";
import type { DashboardMetrics, Entrada, Saida } from "@/types";
import {
  calcularSaldoDiario,
  calcularValorEmCaixa,
} from "@/lib/financeiro";
import { isSupabaseConfigured } from "@/lib/supabase";
import { SupabaseWarning } from "@/components/shared/supabase-warning";
import { toast } from "sonner";
import {
  USE_MOCK_DASHBOARD,
  mockEntradas,
  mockMetrics,
  mockSaidas,
} from "@/lib/mock-dashboard";

export function Dashboard() {
  const [entradas, setEntradas] = useState<Entrada[]>([]);
  const [saidas, setSaidas] = useState<Saida[]>([]);
  const [todasEntradas, setTodasEntradas] = useState<Entrada[]>([]);
  const [todasSaidas, setTodasSaidas] = useState<Saida[]>([]);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [diaId, setDiaId] = useState<string | null>(null);
  const [cofre, setCofre] = useState<ResumoCofre | null>(null);
  const [historicoCofre, setHistoricoCofre] = useState<TransferenciaCofre[]>([]);
  const [avisoCofre, setAvisoCofre] = useState<string | null>(null);
  const [erroPainel, setErroPainel] = useState(false);
  const [mensagemErroPainel, setMensagemErroPainel] = useState<string | null>(null);

  const aplicarMock = useCallback(() => {
    setTodasEntradas(mockEntradas);
    setTodasSaidas(mockSaidas);
    setEntradas(mockEntradas.slice(0, 5));
    setSaidas(mockSaidas.slice(0, 5));
    setMetrics(mockMetrics());
    setLoading(false);
  }, []);

  const carregarDados = useCallback(async () => {
    if (USE_MOCK_DASHBOARD) {
      aplicarMock();
      return true;
    }

    if (!isSupabaseConfigured()) {
      setLoading(false);
      return false;
    }

    setLoading(true);
    try {
      // Garante o dia de hoje com o saldo carregado do dia anterior
      const dia = await obterOuCriarDiaPorData();

      const [
        entradasRecentes,
        saidasRecentes,
        totalE,
        totalS,
        todasE,
        todasS,
      ] = await Promise.all([
        buscarEntradasRecentes(dia.id),
        buscarSaidasRecentes(dia.id),
        totalEntradasDoDia(dia.id),
        totalSaidasDoDia(dia.id),
        buscarEntradasDoDia(dia.id),
        buscarSaidasDoDia(dia.id),
      ]);

      let resumoCofre: ResumoCofre | null = null;
      if (COFRE_HABILITADO) {
        try {
          const [resumo, historico] = await Promise.all([buscarResumoCofre(dia.id), buscarHistoricoCofre()]);
          resumoCofre = resumo;
          setHistoricoCofre(historico);
          setAvisoCofre(null);
        } catch (erro) {
          setAvisoCofre(erro instanceof Error ? erro.message : "Cofre indisponível; saldo de caixa não pode ser confirmado.");
        }
      } else {
        setAvisoCofre("Cofre não configurado. A transferência exige migrations e autenticação anônima do Supabase.");
      }
      setCofre(resumoCofre);
      setDiaId(dia.id);
      setErroPainel(false);
      setMensagemErroPainel(null);

      setEntradas(entradasRecentes);
      setSaidas(saidasRecentes);
      setTodasEntradas(todasE);
      setTodasSaidas(todasS);

      const caixaInicial = Number(dia.caixa_inicial);
      const saldoDiario = calcularSaldoDiario(totalE, totalS);
      setMetrics({
        caixaInicial,
        totalEntradas: totalE,
        totalSaidas: totalS,
        saldoDiario,
        valorEmCaixa: calcularValorEmCaixa(caixaInicial, totalE, totalS) - (resumoCofre?.transferidoNoDia ?? 0),
      });
      return !COFRE_HABILITADO || resumoCofre !== null;
    } catch (erro) {
      setEntradas([]);
      setSaidas([]);
      setTodasEntradas([]);
      setTodasSaidas([]);
      setDiaId(null);
      setCofre(null);
      setHistoricoCofre([]);
      setMetrics(null);
      setErroPainel(true);
      setMensagemErroPainel(erro instanceof Error ? erro.message : "Não foi possível atualizar o painel. Os saldos estão indisponíveis.");
      setAvisoCofre(null);
      return false;
    } finally {
      setLoading(false);
    }
  }, [aplicarMock]);

  useEffect(() => {
    queueMicrotask(() => { void carregarDados(); });
  }, [carregarDados]);

  if (!USE_MOCK_DASHBOARD && !isSupabaseConfigured()) {
    return <SupabaseWarning />;
  }

  return (
    <div className="space-y-5 lg:space-y-7">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <div className="min-w-0 flex-1">
          <Header />
        </div>
        <div className="w-full lg:w-[28rem] lg:shrink-0">
          <QuickActions diaId={diaId} disabled={USE_MOCK_DASHBOARD} historicoCofre={historicoCofre} onTransferirCofre={COFRE_HABILITADO && !loading && !erroPainel && metrics && cofre && diaId ? async (diaOriginal, valor, operacaoId) => { await transferirParaCofre(diaOriginal, valor, operacaoId); const atualizado = await carregarDados(); if (!atualizado) toast.warning("Transferência registrada, mas não foi possível atualizar os saldos. Não repita a operação; tente atualizar o painel."); } : undefined} onEditarUltimoDeposito={COFRE_HABILITADO && !loading && !erroPainel && cofre ? async (operacaoId, valor) => { await editarUltimoDepositoCofre(operacaoId, valor); const atualizado = await carregarDados(); if (!atualizado) toast.warning("Depósito atualizado, mas não foi possível atualizar os saldos. Tente atualizar o painel."); } : undefined} />
        </div>
      </div>

      {erroPainel && !loading ? (
        <div role="alert" className="rounded-xl border border-rose-500/30 p-4 text-sm text-rose-300">
          {mensagemErroPainel ?? "Não foi possível atualizar o painel. Os saldos estão indisponíveis."}
          <button type="button" onClick={() => void carregarDados()} className="ml-2 font-bold underline">Tentar novamente</button>
        </div>
      ) : <MetricCards metrics={metrics} loading={loading} valorCofre={cofre?.total ?? null} avisoCofre={avisoCofre} caixaIndisponivel={COFRE_HABILITADO && !cofre} />}
      {!loading && !erroPainel && COFRE_HABILITADO && !cofre && (
        <button type="button" onClick={() => void carregarDados()} className="text-sm font-bold text-amber-400 underline">Tentar atualizar os saldos</button>
      )}

      {!erroPainel && <>
      <DashboardCharts
        totalEntradas={metrics?.totalEntradas ?? 0}
        totalSaidas={metrics?.totalSaidas ?? 0}
        entradas={todasEntradas}
        saidas={todasSaidas}
        loading={loading}
      />
      <RecentMovements
        entradas={entradas}
        saidas={saidas}
        loading={loading}
        onChanged={USE_MOCK_DASHBOARD ? undefined : carregarDados}
      />
      </>}
    </div>
  );
}
