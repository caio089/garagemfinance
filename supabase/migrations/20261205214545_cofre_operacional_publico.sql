BEGIN;

-- Operação limitada a consultar totais e transferir valores do caixa atual.
-- Usuários anônimos Supabase usam o papel authenticated e só acessam estes RPCs;
-- não recebem acesso direto à tabela de transferências.
CREATE OR REPLACE FUNCTION garagem_privado.resumo_cofre_operacional(p_dia_id uuid)
RETURNS TABLE(total numeric, transferido_no_dia numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sessão Supabase necessária' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT COALESCE(sum(valor), 0), COALESCE(sum(valor) FILTER (WHERE dia_id = p_dia_id), 0)
    FROM public.cofre_transferencias;
END;
$$;
REVOKE ALL ON FUNCTION garagem_privado.resumo_cofre_operacional(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION garagem_privado.resumo_cofre_operacional(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.resumo_cofre_operacional(p_dia_id uuid)
RETURNS TABLE(total numeric, transferido_no_dia numeric)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM garagem_privado.resumo_cofre_operacional(p_dia_id)
$$;
REVOKE ALL ON FUNCTION public.resumo_cofre_operacional(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resumo_cofre_operacional(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION garagem_privado.transferir_cofre_operacional(p_dia_id uuid, p_valor numeric, p_operacao_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_dia public.dias%ROWTYPE;
  v_existente public.cofre_transferencias%ROWTYPE;
  v_saldo numeric;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Sessão Supabase necessária' USING ERRCODE = '42501'; END IF;
  IF p_dia_id IS NULL OR p_operacao_id IS NULL OR p_valor IS NULL OR p_valor::text = 'NaN' OR p_valor <= 0 OR p_valor <> round(p_valor, 2) OR p_valor > 9999999999.99 THEN
    RAISE EXCEPTION 'Valor ou identificador de transferência inválido';
  END IF;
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
  IF v_dia.data <> (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date OR EXISTS (SELECT 1 FROM public.dias WHERE data > v_dia.data) THEN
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
REVOKE ALL ON FUNCTION garagem_privado.transferir_cofre_operacional(uuid, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION garagem_privado.transferir_cofre_operacional(uuid, numeric, uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.transferir_cofre_operacional(p_dia_id uuid, p_valor numeric, p_operacao_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT garagem_privado.transferir_cofre_operacional(p_dia_id, p_valor, p_operacao_id)
$$;
REVOKE ALL ON FUNCTION public.transferir_cofre_operacional(uuid, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transferir_cofre_operacional(uuid, numeric, uuid) TO authenticated;

COMMIT;
