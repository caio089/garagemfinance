"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Minus, Plus, LockKeyhole, Pencil } from "lucide-react";
import { toast } from "sonner";
import { currencyNumberToInput, formatCurrency, formatDate, formatTime, maskCurrencyInput, parseCurrencyInput } from "@/lib/format";
import { TransferenciaRecusada, type TransferenciaCofre } from "@/services/cofre.service";

const PENDENCIA_KEY = "garagem_cofre_transferencia_pendente_v1";
interface Pendencia { id: string; diaId: string; valor: number; recusada?: string }

interface QuickActionsProps {
  disabled?: boolean;
  diaId: string | null;
  historicoCofre?: TransferenciaCofre[];
  onTransferirCofre?: (diaId: string, valor: number, operacaoId: string) => Promise<void>;
  onEditarUltimoDeposito?: (operacaoId: string, valor: number) => Promise<void>;
}

export function QuickActions({ disabled = false, diaId, historicoCofre = [], onTransferirCofre, onEditarUltimoDeposito }: QuickActionsProps) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [pendencia, setPendencia] = useState<Pendencia | null>(null);
  const [armazenamentoPronto, setArmazenamentoPronto] = useState(false);
  const [erroArmazenamento, setErroArmazenamento] = useState(false);
  const [depositoEditando, setDepositoEditando] = useState<TransferenciaCofre | null>(null);
  const emEnvio = useRef(false);
  useEffect(() => {
    const carregar = () => {
      try {
        const raw = localStorage.getItem(PENDENCIA_KEY);
        const item = raw ? JSON.parse(raw) as Pendencia : null;
        if (item && (typeof item.id !== "string" || typeof item.diaId !== "string" || !Number.isFinite(item.valor) || item.valor <= 0 || (item.recusada !== undefined && typeof item.recusada !== "string"))) throw new Error("Pendência inválida");
        setPendencia(item);
        if (item) setValor(currencyNumberToInput(item.valor));
        setErroArmazenamento(false);
      } catch { setErroArmazenamento(true); }
      setArmazenamentoPronto(true);
    };
    queueMicrotask(carregar);
    const aoAlterar = (evento: StorageEvent) => { if (evento.key === PENDENCIA_KEY || evento.key === null) carregar(); };
    window.addEventListener("storage", aoAlterar);
    return () => window.removeEventListener("storage", aoAlterar);
  }, []);
  const transferir = async () => {
    if (emEnvio.current || !armazenamentoPronto || erroArmazenamento || pendencia?.recusada) return;
    const numero = pendencia?.valor ?? parseCurrencyInput(valor);
    if (!Number.isFinite(numero) || numero <= 0) { toast.error("Informe um valor válido."); return; }
    if (depositoEditando) {
      if (!onEditarUltimoDeposito) return;
      emEnvio.current = true;
      setSalvando(true);
      try {
        await onEditarUltimoDeposito(depositoEditando.id, numero);
        setDepositoEditando(null);
        setValor("");
        toast.success("Último depósito atualizado.");
      } catch (erro) {
        toast.error(erro instanceof Error ? erro.message : "Não foi possível atualizar o depósito.");
      } finally { emEnvio.current = false; setSalvando(false); }
      return;
    }
    if (!onTransferirCofre || !diaId) return;
    emEnvio.current = true;
    setSalvando(true);
    let atual: Pendencia | null = null;
    try {
      atual = pendencia ?? { id: crypto.randomUUID(), diaId, valor: numero };
      // Salva antes da requisição; sem armazenamento confiável não inicia a transferência.
      localStorage.setItem(PENDENCIA_KEY, JSON.stringify(atual));
      setPendencia(atual);
      await onTransferirCofre(atual.diaId, atual.valor, atual.id);
      localStorage.removeItem(PENDENCIA_KEY);
      setPendencia(null);
      setAberto(false);
      setValor("");
      toast.success("Transferência para o cofre registrada.");
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : typeof erro === "object" && erro !== null && "message" in erro ? String(erro.message) : "Não foi possível transferir para o cofre.";
      if (erro instanceof TransferenciaRecusada && atual) {
        const recusada = { ...atual, recusada: mensagem };
        try {
          localStorage.setItem(PENDENCIA_KEY, JSON.stringify(recusada));
          setPendencia(recusada);
        } catch {
          setErroArmazenamento(true);
        }
      }
      toast.error(mensagem);
    } finally { emEnvio.current = false; setSalvando(false); }
  };
  const descartarRecusada = () => {
    if (!pendencia?.recusada || salvando) return;
    try {
      localStorage.removeItem(PENDENCIA_KEY);
      setPendencia(null);
      setValor("");
      toast.info("Transferência recusada descartada. Nenhum valor foi transferido.");
    } catch {
      setErroArmazenamento(true);
      toast.error("Não foi possível atualizar o armazenamento. A pendência continua bloqueada.");
    }
  };
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      <button type="button" disabled={disabled || !onTransferirCofre || !armazenamentoPronto || erroArmazenamento} onClick={() => { setDepositoEditando(null); setAberto(true); }} className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-amber-400 px-2 text-sm font-bold text-black hover:bg-amber-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-600">
        <LockKeyhole className="h-5 w-5" /> Cofre
      </button>
      {erroArmazenamento && <p role="alert" className="col-span-3 text-sm text-rose-400">Não foi possível verificar a transferência pendente neste navegador. O cofre está bloqueado para evitar duplicação.</p>}
      <motion.div whileTap={{ scale: disabled ? 1 : 0.97 }}>
        <Link
          href={disabled ? "#" : "/entrada"}
          aria-disabled={disabled}
          onClick={(e) => {
            if (disabled) e.preventDefault();
          }}
          className={`flex h-14 items-center justify-center gap-2 rounded-2xl text-base font-bold transition-all ${
            disabled
              ? "cursor-not-allowed bg-zinc-800/80 text-zinc-600"
              : "bg-emerald-500 text-black shadow-lg shadow-emerald-500/25 hover:bg-emerald-400 hover:shadow-emerald-400/30"
          }`}
        >
          <Plus className="h-5 w-5" strokeWidth={2.75} />
          Entrada
        </Link>
      </motion.div>

      <motion.div whileTap={{ scale: disabled ? 1 : 0.97 }}>
        <Link
          href={disabled ? "#" : "/saida"}
          aria-disabled={disabled}
          onClick={(e) => {
            if (disabled) e.preventDefault();
          }}
          className={`flex h-14 items-center justify-center gap-2 rounded-2xl text-base font-bold transition-all ${
            disabled
              ? "cursor-not-allowed bg-zinc-800/80 text-zinc-600"
              : "bg-rose-500 text-white shadow-lg shadow-rose-500/25 hover:bg-rose-400 hover:shadow-rose-400/30"
          }`}
        >
          <Minus className="h-5 w-5" strokeWidth={2.75} />
          Saída
        </Link>
      </motion.div>
      {aberto && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onClick={() => { if (!salvando) setAberto(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="titulo-cofre" className="w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-5" onClick={(e) => e.stopPropagation()}>
          <h2 id="titulo-cofre" className="text-lg font-bold text-white">{depositoEditando ? "Editar último depósito" : "Transferir para o cofre"}</h2>
          <p className="text-sm text-zinc-400">{depositoEditando ? "O valor será ajustado no cofre e no saldo do caixa." : "O valor será retirado do caixa e guardado no cofre."}</p>
          <label htmlFor="valor-cofre" className="block text-sm text-zinc-300">Valor</label>
          {pendencia && <p role="alert" className="text-sm text-amber-400">{pendencia.recusada ? `O banco recusou a transferência: ${pendencia.recusada}. Nenhum valor foi transferido; você pode descartá-la.` : `Há uma transferência pendente de confirmação. A nova tentativa usará o mesmo valor e identificador${pendencia.diaId !== diaId ? " do dia original" : ""}.`}</p>}
          <input id="valor-cofre" autoFocus type="text" inputMode="decimal" value={valor} disabled={(!depositoEditando && !!pendencia) || salvando} onChange={(e) => setValor(maskCurrencyInput(e.target.value))} placeholder="0,00" className="h-12 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-center text-lg text-white" />
          <div className="flex gap-2"><button type="button" disabled={salvando} onClick={() => { setDepositoEditando(null); setValor(""); setAberto(false); }} className="flex-1 rounded-xl bg-zinc-800 px-3 py-3 text-sm font-bold text-white">Fechar</button>{pendencia?.recusada && !depositoEditando ? <button type="button" disabled={salvando || erroArmazenamento} onClick={descartarRecusada} className="flex-1 rounded-xl bg-amber-400 px-3 py-3 text-sm font-bold text-black disabled:opacity-50">Descartar recusada</button> : <button type="button" disabled={salvando || erroArmazenamento} onClick={() => void transferir()} className="flex-1 rounded-xl bg-amber-400 px-3 py-3 text-sm font-bold text-black disabled:opacity-50">{salvando ? "Salvando..." : depositoEditando ? "Salvar alteração" : pendencia ? "Tentar novamente" : "Transferir"}</button>}</div>
          <div className="border-t border-zinc-800 pt-4">
            <h3 className="text-sm font-bold text-white">Histórico de depósitos</h3>
            {historicoCofre.length === 0 ? <p className="mt-2 text-sm text-zinc-500">Nenhum depósito registrado.</p> : <ul className="mt-2 max-h-44 space-y-2 overflow-y-auto">{historicoCofre.map((deposito, indice) => <li key={deposito.id} className="flex items-center justify-between gap-3 rounded-lg bg-zinc-900 px-3 py-2 text-sm"><span className="min-w-0 text-zinc-300">{formatDate(deposito.data)} às {formatTime(deposito.createdAt)}</span><span className="ml-auto whitespace-nowrap font-bold text-amber-300">{formatCurrency(deposito.valor)}</span>{indice === 0 && onEditarUltimoDeposito && <button type="button" disabled={salvando || !!pendencia} onClick={() => { setDepositoEditando(deposito); setValor(currencyNumberToInput(deposito.valor)); }} aria-label="Editar último depósito" className="rounded p-1 text-amber-300 hover:bg-zinc-800 disabled:opacity-40"><Pencil className="h-4 w-4" /></button>}</li>)}</ul>}
            {historicoCofre.length > 0 && <p className="mt-2 text-xs text-zinc-500">Apenas o último depósito pode ser editado.</p>}
          </div>
        </div>
      </div>}
    </div>
  );
}
