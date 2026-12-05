BEGIN;

-- Marcador público mínimo: revela apenas se o cofre já recebeu depósito.
-- Nunca oferece leitura de valores nem permite que clientes alterem o marcador.
CREATE SCHEMA IF NOT EXISTS garagem_privado;
REVOKE ALL ON SCHEMA garagem_privado FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA garagem_privado TO authenticated;
LOCK TABLE public.cofre_transferencias IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE public.cofre_ativacao (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  ativo boolean NOT NULL DEFAULT false
);
INSERT INTO public.cofre_ativacao (id, ativo)
  SELECT true, EXISTS (SELECT 1 FROM public.cofre_transferencias);
ALTER TABLE public.cofre_ativacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cofre_ativacao FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cofre_ativacao TO anon, authenticated;
CREATE POLICY "Consultar ativação do cofre" ON public.cofre_ativacao FOR SELECT TO anon, authenticated USING (true);

CREATE FUNCTION garagem_privado.marcar_cofre_ativo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Sessão necessária' USING ERRCODE = '42501'; END IF;
  UPDATE public.cofre_ativacao SET ativo = true WHERE id = true;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION garagem_privado.marcar_cofre_ativo() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER marcar_cofre_ativo_apos_deposito AFTER INSERT ON public.cofre_transferencias
  FOR EACH ROW EXECUTE FUNCTION garagem_privado.marcar_cofre_ativo();

-- Garante apenas o dia corrente sem expor a tabela nem o total do cofre.
-- Requer identidade Supabase (inclusive usuário anônimo, se habilitado no projeto).
CREATE OR REPLACE FUNCTION garagem_privado.garantir_dia_atual_fila()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_hoje date;
  v_dia_id uuid;
  v_anterior public.dias%ROWTYPE;
  v_saldo numeric := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sessão Supabase necessária para iniciar o dia' USING ERRCODE = '42501';
  END IF;
  LOCK TABLE public.dias IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.entradas IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.saidas IN SHARE ROW EXCLUSIVE MODE;
  v_hoje := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date;
  SELECT id INTO v_dia_id FROM public.dias WHERE data = v_hoje LIMIT 1;
  IF FOUND THEN RETURN v_dia_id; END IF;
  IF EXISTS (SELECT 1 FROM public.dias WHERE data > v_hoje) THEN
    RAISE EXCEPTION 'Há dia futuro cadastrado; reconcilie o caixa antes de iniciar hoje';
  END IF;
  SELECT * INTO v_anterior FROM public.dias WHERE data < v_hoje ORDER BY data DESC, created_at DESC LIMIT 1;
  IF FOUND THEN
    SELECT v_anterior.caixa_inicial
      + COALESCE((SELECT sum(valor) FROM public.entradas WHERE dia_id = v_anterior.id), 0)
      - COALESCE((SELECT sum(valor) FROM public.saidas WHERE dia_id = v_anterior.id), 0)
      - COALESCE((SELECT sum(valor) FROM public.cofre_transferencias WHERE dia_id = v_anterior.id), 0)
      INTO v_saldo;
  END IF;
  INSERT INTO public.dias (data, caixa_inicial, status)
    VALUES (v_hoje, greatest(0, v_saldo), 'iniciado') RETURNING id INTO v_dia_id;
  RETURN v_dia_id;
END;
$$;
REVOKE ALL ON FUNCTION garagem_privado.garantir_dia_atual_fila() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION garagem_privado.garantir_dia_atual_fila() TO authenticated;
CREATE OR REPLACE FUNCTION public.garantir_dia_atual_fila()
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT garagem_privado.garantir_dia_atual_fila() $$;
REVOKE ALL ON FUNCTION public.garantir_dia_atual_fila() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.garantir_dia_atual_fila() TO authenticated;

-- Finaliza somente um item existente e registra sua entrada uma única vez.
-- Mantém a data original do atendimento e não expõe dados do cofre.
CREATE OR REPLACE FUNCTION garagem_privado.finalizar_fila_com_entrada(p_fila_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fila public.fila_lavagem%ROWTYPE;
  v_compra date;
  v_hoje date;
  v_dia_id uuid;
  v_entrada_id uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sessão Supabase necessária para finalizar' USING ERRCODE = '42501';
  END IF;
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
GRANT EXECUTE ON FUNCTION garagem_privado.finalizar_fila_com_entrada(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.finalizar_fila_com_entrada(p_fila_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT garagem_privado.finalizar_fila_com_entrada(p_fila_id) $$;
REVOKE ALL ON FUNCTION public.finalizar_fila_com_entrada(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalizar_fila_com_entrada(uuid) TO authenticated;

COMMIT;
