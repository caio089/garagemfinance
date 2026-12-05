-- Transferências internas não são despesas e não alteram o lucro.
CREATE TABLE public.cofre_transferencias (
  id uuid PRIMARY KEY,
  dia_id uuid NOT NULL REFERENCES public.dias(id),
  valor numeric(12,2) NOT NULL CHECK (valor > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX cofre_transferencias_dia_id_idx ON public.cofre_transferencias (dia_id);
ALTER TABLE public.cofre_transferencias ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cofre_transferencias FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cofre_transferencias TO authenticated;
CREATE POLICY "Financeiro autorizado pode consultar cofre"
  ON public.cofre_transferencias FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND (SELECT auth.jwt())->'app_metadata'->>'financeiro' = 'true');

CREATE OR REPLACE FUNCTION public.resumo_cofre(p_dia_id uuid)
RETURNS TABLE(total numeric, transferido_no_dia numeric)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.jwt())->'app_metadata'->>'financeiro' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Sem autorização para consultar o cofre' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT COALESCE(sum(valor), 0), COALESCE(sum(valor) FILTER (WHERE dia_id = p_dia_id), 0)
    FROM public.cofre_transferencias;
END;
$$;
REVOKE ALL ON FUNCTION public.resumo_cofre(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resumo_cofre(uuid) TO authenticated;

-- A escrita só ocorre por esta função, que valida o usuário antes de usar
-- privilégios elevados e serializa as transferências do mesmo dia.
CREATE OR REPLACE FUNCTION public.transferir_para_cofre(p_dia_id uuid, p_valor numeric, p_operacao_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_dia public.dias%ROWTYPE;
  v_saldo numeric;
  v_existente public.cofre_transferencias%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.jwt())->'app_metadata'->>'financeiro' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Sem autorização para movimentar o cofre' USING ERRCODE = '42501';
  END IF;
  IF p_operacao_id IS NULL OR p_valor IS NULL OR p_valor <= 0 OR p_valor <> round(p_valor, 2) OR p_valor > 9999999999.99 THEN
    RAISE EXCEPTION 'Valor ou identificador de transferência inválido';
  END IF;
  -- Serializa com a edição financeira e com a criação de dias posteriores.
  LOCK TABLE public.dias IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.entradas IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.saidas IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO v_dia FROM public.dias WHERE id = p_dia_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dia não encontrado'; END IF;
  SELECT * INTO v_existente FROM public.cofre_transferencias WHERE id = p_operacao_id;
  IF FOUND THEN
    IF v_existente.dia_id = p_dia_id AND v_existente.valor = p_valor THEN RETURN; END IF;
    RAISE EXCEPTION 'Identificador de transferência já utilizado';
  END IF;
  IF v_dia.data <> (now() AT TIME ZONE 'America/Fortaleza')::date OR EXISTS (SELECT 1 FROM public.dias WHERE data > v_dia.data) THEN
    RAISE EXCEPTION 'Só é possível transferir do caixa do dia atual';
  END IF;
  SELECT v_dia.caixa_inicial
    + COALESCE((SELECT sum(valor) FROM public.entradas WHERE dia_id = p_dia_id), 0)
    - COALESCE((SELECT sum(valor) FROM public.saidas WHERE dia_id = p_dia_id), 0)
    - COALESCE((SELECT sum(valor) FROM public.cofre_transferencias WHERE dia_id = p_dia_id), 0)
    INTO v_saldo;
  IF p_valor > v_saldo THEN RAISE EXCEPTION 'Valor maior que o saldo em caixa'; END IF;
  INSERT INTO public.cofre_transferencias (id, dia_id, valor) VALUES (p_operacao_id, p_dia_id, p_valor);
  UPDATE public.dias SET caixa_final = NULL WHERE id = p_dia_id;
END;
$$;
REVOKE ALL ON FUNCTION public.transferir_para_cofre(uuid, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transferir_para_cofre(uuid, numeric, uuid) TO authenticated;
