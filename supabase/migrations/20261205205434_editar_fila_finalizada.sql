-- A edição e a entrada vinculada são alteradas na mesma transação.
-- Apenas contas financeiras verificadas pelo Supabase podem chamar esta função.
CREATE OR REPLACE FUNCTION public.editar_fila_finalizada(p_original jsonb, p_novo jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fila public.fila_lavagem%ROWTYPE;
  v_entrada public.entradas%ROWTYPE;
  v_id uuid := (p_original->>'id')::uuid;
  v_carro text := trim(coalesce(p_novo->>'carro', ''));
  v_nome text := trim(coalesce(p_novo->>'nome', ''));
  v_whatsapp text := regexp_replace(coalesce(p_novo->>'whatsapp', ''), '[^0-9]', '', 'g');
  v_servico text := trim(coalesce(p_novo->>'servico_nome', ''));
  v_base numeric := (p_novo->>'servico_valor_base')::numeric;
  v_valor numeric := (p_novo->>'servico_valor')::numeric;
  v_servico_id uuid := nullif(p_novo->>'servico_lavagem_id', '')::uuid;
  v_telefone_anterior text;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.jwt())->'app_metadata'->>'financeiro' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Entre com uma conta financeira autorizada no Supabase' USING ERRCODE = '42501';
  END IF;
  -- Serializa com outras operações financeiras que adquiram o mesmo lock.
  LOCK TABLE public.dias IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.entradas IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.saidas IN SHARE ROW EXCLUSIVE MODE;
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'fila_lavagem' AND column_name IN ('cliente_id', 'entrada_id', 'servico_valor_base', 'polimento', 'servico_extra_valor', 'servico_extra_descricao')) <> 6 THEN
    RAISE EXCEPTION 'As migrations 010 e 013 são necessárias para editar finalizados';
  END IF;
  IF v_id IS NULL OR v_carro = '' OR v_nome = '' OR length(v_whatsapp) NOT BETWEEN 10 AND 11 OR v_servico = '' OR v_base IS NULL OR v_valor IS NULL OR v_base::text = 'NaN' OR v_valor::text = 'NaN' OR v_base < 0 OR v_valor < 0 OR v_base > 9999999999.99 OR v_valor > 9999999999.99 OR v_base <> round(v_base, 2) OR v_valor <> round(v_valor, 2) THEN
    RAISE EXCEPTION 'Confira os dados e os valores do atendimento';
  END IF;
  SELECT * INTO v_fila FROM public.fila_lavagem WHERE id = v_id FOR UPDATE;
  IF NOT FOUND OR v_fila.status <> 'finalizado' THEN RAISE EXCEPTION 'O atendimento não está finalizado'; END IF;
  IF v_fila.entrada_id IS NULL THEN RAISE EXCEPTION 'Atendimento antigo sem entrada vinculada: edição bloqueada para proteger o relatório'; END IF;
  IF v_fila.placa IS DISTINCT FROM p_original->>'placa'
    OR v_fila.nome_proprietario IS DISTINCT FROM p_original->>'nome_proprietario'
    OR v_fila.whatsapp IS DISTINCT FROM p_original->>'whatsapp'
    OR v_fila.servico_nome IS DISTINCT FROM p_original->>'servico_nome'
    OR v_fila.servico_valor IS DISTINCT FROM (p_original->>'servico_valor')::numeric
    OR v_fila.servico_valor_base IS DISTINCT FROM (p_original->>'servico_valor_base')::numeric
    OR v_fila.polimento IS DISTINCT FROM (p_original->>'polimento')::boolean
    OR v_fila.servico_extra_valor IS DISTINCT FROM (p_original->>'servico_extra_valor')::numeric
    OR v_fila.servico_extra_descricao IS DISTINCT FROM p_original->>'servico_extra_descricao'
    OR v_fila.servico_lavagem_id IS DISTINCT FROM nullif(p_original->>'servico_lavagem_id', '')::uuid
    OR v_fila.entrada_id IS DISTINCT FROM nullif(p_original->>'entrada_id', '')::uuid THEN
    RAISE EXCEPTION 'Atendimento alterado por outra pessoa. Atualize antes de editar novamente';
  END IF;
  SELECT * INTO v_entrada FROM public.entradas WHERE id = v_fila.entrada_id FOR UPDATE;
  IF NOT FOUND OR v_entrada.tipo <> 'lavagem'
    OR v_entrada.valor IS DISTINCT FROM v_fila.servico_valor
    OR v_entrada.servico_lavagem_id IS DISTINCT FROM v_fila.servico_lavagem_id
    OR v_entrada.descricao IS DISTINCT FROM ('Lavagem: ' || v_fila.servico_nome || ' · Fila · ' || v_fila.nome_proprietario) THEN
    RAISE EXCEPTION 'Entrada vinculada não corresponde ao atendimento. Edição bloqueada para proteger o relatório';
  END IF;
  IF v_valor IS DISTINCT FROM v_entrada.valor AND (
    NOT EXISTS (SELECT 1 FROM public.dias origem WHERE origem.id = v_entrada.dia_id AND origem.data = (now() AT TIME ZONE 'America/Fortaleza')::date)
    OR EXISTS (SELECT 1 FROM public.dias posterior JOIN public.dias origem ON origem.id = v_entrada.dia_id WHERE posterior.data > origem.data)
  ) THEN
    RAISE EXCEPTION 'Alterar o valor de um dia anterior exige reconciliação dos caixas seguintes';
  END IF;
  UPDATE public.entradas SET descricao = 'Lavagem: ' || v_servico || ' · Fila · ' || v_nome,
    valor = v_valor, servico_lavagem_id = v_servico_id WHERE id = v_entrada.id;
  IF v_valor IS DISTINCT FROM v_entrada.valor THEN UPDATE public.dias SET caixa_final = NULL WHERE id = v_entrada.dia_id; END IF;
  v_telefone_anterior := regexp_replace(v_fila.whatsapp, '[^0-9]', '', 'g');
  IF length(v_telefone_anterior) IN (12, 13) AND left(v_telefone_anterior, 2) = '55' THEN v_telefone_anterior := substr(v_telefone_anterior, 3); END IF;
  UPDATE public.fila_lavagem SET placa = left(v_carro, 40), nome_proprietario = v_nome,
    whatsapp = v_whatsapp, servico_nome = v_servico, servico_valor_base = v_base,
    servico_valor = v_valor, servico_lavagem_id = v_servico_id,
    cliente_veiculo_id = CASE WHEN v_telefone_anterior <> v_whatsapp THEN NULL ELSE cliente_veiculo_id END,
    cliente_id = CASE WHEN v_telefone_anterior <> v_whatsapp THEN NULL ELSE cliente_id END
    WHERE id = v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.editar_fila_finalizada(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.editar_fila_finalizada(jsonb, jsonb) TO authenticated;
