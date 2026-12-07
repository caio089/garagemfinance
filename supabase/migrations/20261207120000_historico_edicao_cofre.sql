BEGIN;

-- Expõe somente os dados necessários para a tela operacional, em vez da tabela privada.
CREATE OR REPLACE FUNCTION garagem_privado.historico_cofre_operacional()
RETURNS TABLE(id uuid, valor numeric, created_at timestamptz, data date)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id, t.valor, t.created_at, d.data
  FROM public.cofre_transferencias t
  JOIN public.dias d ON d.id = t.dia_id
  ORDER BY t.created_at DESC, t.id DESC
$$;
REVOKE ALL ON FUNCTION garagem_privado.historico_cofre_operacional() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION garagem_privado.historico_cofre_operacional() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.historico_cofre_operacional()
RETURNS TABLE(id uuid, valor numeric, created_at timestamptz, data date)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM garagem_privado.historico_cofre_operacional()
$$;
REVOKE ALL ON FUNCTION public.historico_cofre_operacional() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.historico_cofre_operacional() TO anon, authenticated;

CREATE OR REPLACE FUNCTION garagem_privado.editar_ultimo_deposito_cofre(p_operacao_id uuid, p_valor numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ultimo public.cofre_transferencias%ROWTYPE;
  v_dia public.dias%ROWTYPE;
  v_saldo numeric;
BEGIN
  IF p_operacao_id IS NULL OR p_valor IS NULL OR p_valor::text = 'NaN' OR p_valor <= 0 OR p_valor <> round(p_valor, 2) OR p_valor > 9999999999.99 THEN
    RAISE EXCEPTION 'Valor ou identificador de transferência inválido';
  END IF;
  LOCK TABLE public.dias IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.entradas IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.saidas IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.cofre_transferencias IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO v_ultimo FROM public.cofre_transferencias ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_ultimo.id <> p_operacao_id THEN
    RAISE EXCEPTION 'Só é possível editar o último depósito do cofre';
  END IF;
  SELECT * INTO v_dia FROM public.dias WHERE id = v_ultimo.dia_id FOR UPDATE;
  IF v_dia.data <> (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date OR EXISTS (SELECT 1 FROM public.dias WHERE data > v_dia.data) THEN
    RAISE EXCEPTION 'Só é possível editar o depósito do dia atual';
  END IF;
  SELECT v_dia.caixa_inicial
    + COALESCE((SELECT sum(valor) FROM public.entradas WHERE dia_id = v_dia.id), 0)
    - COALESCE((SELECT sum(valor) FROM public.saidas WHERE dia_id = v_dia.id), 0)
    - COALESCE((SELECT sum(valor) FROM public.cofre_transferencias WHERE dia_id = v_dia.id), 0)
    + v_ultimo.valor
    INTO v_saldo;
  IF p_valor > v_saldo THEN RAISE EXCEPTION 'Valor maior que o saldo em caixa'; END IF;
  UPDATE public.cofre_transferencias SET valor = p_valor WHERE id = v_ultimo.id;
  UPDATE public.dias SET caixa_final = NULL WHERE id = v_dia.id;
END;
$$;
REVOKE ALL ON FUNCTION garagem_privado.editar_ultimo_deposito_cofre(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION garagem_privado.editar_ultimo_deposito_cofre(uuid, numeric) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.editar_ultimo_deposito_cofre(p_operacao_id uuid, p_valor numeric)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT garagem_privado.editar_ultimo_deposito_cofre(p_operacao_id, p_valor)
$$;
REVOKE ALL ON FUNCTION public.editar_ultimo_deposito_cofre(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.editar_ultimo_deposito_cofre(uuid, numeric) TO anon, authenticated;

COMMIT;
