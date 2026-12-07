BEGIN;

-- O Cofre operacional funciona sem login. A finalização da fila precisa usar
-- o mesmo modelo: a função continua sendo a única via de escrita e mantém as
-- travas e validações financeiras, mas não exige uma sessão Supabase.
CREATE OR REPLACE FUNCTION garagem_privado.finalizar_fila_com_entrada(p_fila_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fila public.fila_lavagem%ROWTYPE;
  v_compra date;
  v_hoje date;
  v_dia_id uuid;
  v_entrada_id uuid;
BEGIN
  IF p_fila_id IS NULL THEN RAISE EXCEPTION 'Atendimento inválido'; END IF;
  LOCK TABLE public.dias IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.entradas IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.saidas IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO v_fila FROM public.fila_lavagem WHERE id = p_fila_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Atendimento não encontrado'; END IF;
  IF v_fila.status = 'finalizado' THEN
    IF v_fila.entrada_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.entradas WHERE id = v_fila.entrada_id) THEN RETURN; END IF;
    RAISE EXCEPTION 'Atendimento já finalizado sem entrada vinculada; verifique o relatório antes de repetir';
  END IF;
  IF v_fila.status NOT IN ('aguardando', 'em_andamento') OR v_fila.entrada_id IS NOT NULL THEN
    RAISE EXCEPTION 'Atendimento não pode ser finalizado automaticamente';
  END IF;
  v_compra := (v_fila.created_at AT TIME ZONE 'America/Fortaleza')::date;
  v_hoje := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date;
  IF v_compra > v_hoje THEN RAISE EXCEPTION 'Data do atendimento está no futuro'; END IF;
  SELECT id INTO v_dia_id FROM public.dias WHERE data = v_compra LIMIT 1;
  IF v_compra = v_hoje AND v_dia_id IS NULL THEN
    v_dia_id := garagem_privado.garantir_dia_atual_fila();
  ELSIF v_dia_id IS NULL THEN
    RAISE EXCEPTION 'Dia da compra anterior não existe; é necessário reconciliar o caixa';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dias WHERE data > v_compra) THEN
    RAISE EXCEPTION 'Atendimento de dia anterior requer reconciliação dos caixas seguintes';
  END IF;
  INSERT INTO public.entradas (dia_id, tipo, categoria, polimento, valor, desconto, descricao, servico_lavagem_id)
    VALUES (v_dia_id, 'lavagem', 'outro', v_fila.polimento OR lower(v_fila.servico_nome) LIKE '%polimento%',
      v_fila.servico_valor, 0, 'Lavagem: ' || v_fila.servico_nome || ' · Fila · ' || v_fila.nome_proprietario,
      v_fila.servico_lavagem_id) RETURNING id INTO v_entrada_id;
  UPDATE public.fila_lavagem SET status = 'finalizado', finalizado_at = clock_timestamp(), entrada_id = v_entrada_id
    WHERE id = v_fila.id;
  UPDATE public.dias SET caixa_final = NULL WHERE id = v_dia_id;
END;
$$;
REVOKE ALL ON FUNCTION garagem_privado.finalizar_fila_com_entrada(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION garagem_privado.finalizar_fila_com_entrada(uuid) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.finalizar_fila_com_entrada(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalizar_fila_com_entrada(uuid) TO anon, authenticated;

COMMIT;
