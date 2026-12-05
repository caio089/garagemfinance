"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { maskCurrencyInput, parseCurrencyInput } from "@/lib/format";
import { obterOuCriarDiaPorData } from "@/services/dias.service";
import { criarSaida } from "@/services/saidas.service";
import { SAIDA_CATEGORIA_LABELS } from "@/types";
import type { SaidaCategoria } from "@/types";
import { toast } from "sonner";
import { ChefHat, Droplets, Users, Wrench, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

const categorias: {
  value: SaidaCategoria;
  label: string;
  hint?: string;
  icon: typeof ChefHat;
}[] = [
  { value: "cozinha", label: "Cozinha", icon: ChefHat },
  { value: "funcionario", label: "Funcionário", icon: Users },
  { value: "lava_jato", label: "Lava-jato", icon: Droplets },
  {
    value: "custos_operacionais",
    label: "Custos operacionais",
    hint: "Água, luz, internet...",
    icon: Zap,
  },
  { value: "manutencao", label: "Manutenção", icon: Wrench },
];

export function SaidaForm() {
  const router = useRouter();
  const [categoria, setCategoria] = useState<SaidaCategoria>("funcionario");
  const [subcategoria, setSubcategoria] = useState("");
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    const valorNumerico = parseCurrencyInput(valor);
    if (valorNumerico <= 0) {
      toast.error("Informe um valor válido.");
      return;
    }
    if (categoria === "cozinha" && !subcategoria) {
      toast.error("Selecione uma subcategoria de cozinha.");
      return;
    }

    setLoading(true);
    try {
      const dia = await obterOuCriarDiaPorData();

      await criarSaida({
        diaId: dia.id,
        categoria,
        valor: valorNumerico,
        descricao: categoria === "cozinha"
          ? [subcategoria, descricao.trim()].filter(Boolean).join(" · ")
          : descricao || undefined,
      });

      toast.success("Saída registrada!");
      router.push("/");
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Erro ao registrar saída.";
      console.error("Erro ao registrar saída:", err);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Label className="block text-center text-zinc-400">Categoria</Label>
        <div className="space-y-2">
          {categorias.map((cat) => {
            const Icon = cat.icon;
            return (
              <button
                key={cat.value}
                type="button"
                onClick={() => setCategoria(cat.value)}
                className={cn(
                  "flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 px-4 py-3.5 transition-all active:scale-[0.99]",
                  categoria === cat.value
                    ? "border-rose-400 bg-rose-500/15"
                    : "border-zinc-800 bg-zinc-900"
                )}
              >
                <div
                  className={cn(
                    "flex h-11 w-11 items-center justify-center rounded-xl",
                    categoria === cat.value
                      ? "bg-rose-500/25 text-rose-400"
                      : "bg-zinc-800 text-zinc-500"
                  )}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <span
                    className={cn(
                      "block text-base font-semibold",
                      categoria === cat.value ? "text-rose-400" : "text-white"
                    )}
                  >
                    {SAIDA_CATEGORIA_LABELS[cat.value]}
                  </span>
                  {cat.hint && (
                    <span className="mt-0.5 block text-xs text-zinc-500">
                      {cat.hint}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
        {categoria === "cozinha" && (
          <div className="space-y-2">
            <Label className="block text-center text-zinc-400">Subcategoria de cozinha</Label>
            <div className="grid grid-cols-2 gap-2">
              {["Refrigerante", "Cerveja", "Carne", "Supermercado"].map((opcao) => (
                <button key={opcao} type="button" onClick={() => setSubcategoria(opcao)}
                  className={cn("rounded-xl border-2 px-3 py-3 text-sm font-semibold", subcategoria === opcao ? "border-rose-400 bg-rose-500/15 text-rose-300" : "border-zinc-800 bg-zinc-900 text-white")}>
                  {opcao}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="valor" className="block text-center text-zinc-400">
          Valor
        </Label>
        <div className="relative">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-rose-400">
            R$
          </span>
          <input
            id="valor"
            type="text"
            inputMode="decimal"
            placeholder="0,00"
            value={valor}
            onChange={(e) => setValor(maskCurrencyInput(e.target.value))}
            className="h-16 w-full rounded-2xl border-2 border-zinc-800 bg-zinc-900 pl-12 pr-4 text-center text-2xl font-bold text-white placeholder:text-zinc-600 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-400/20"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label
          htmlFor="descricao-saida"
          className="block text-center text-zinc-400"
        >
          Descrição
        </Label>
        <input
          id="descricao-saida"
          type="text"
          placeholder="Ex: Pagamento auxiliar"
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          className="h-14 w-full rounded-2xl border-2 border-zinc-800 bg-zinc-900 px-4 text-center text-base text-white placeholder:text-zinc-600 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-400/20"
        />
      </div>

      <motion.div whileTap={{ scale: 0.98 }}>
        <Button
          onClick={handleSubmit}
          disabled={loading}
          className="h-14 w-full rounded-2xl bg-rose-500 text-base font-bold text-white shadow-lg shadow-rose-500/25 hover:bg-rose-400"
        >
          {loading ? "Salvando..." : "Registrar saída"}
        </Button>
      </motion.div>
    </div>
  );
}
