-- Apply before deploying the student-management actions.
-- All quota/account changes below run in a single PostgreSQL transaction.
BEGIN;
ALTER TABLE public.allocations ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS allocations_student_normalized_idx ON public.allocations (lower(btrim(student_email)));
CREATE INDEX IF NOT EXISTS tickets_allocator_normalized_idx ON public.tickets (lower(btrim(allocated_by)));

CREATE TABLE IF NOT EXISTS public.student_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_email text NOT NULL,
  deleted_user_id uuid,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  returned_quota integer NOT NULL,
  cancelled_tickets integer NOT NULL,
  preserved_checkins integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.student_deletions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.student_deletions TO authenticated;
CREATE POLICY "Admins can read student deletion history" ON public.student_deletions
  FOR SELECT TO authenticated USING (public.get_user_role()::text IN ('admin', 'super_admin'));

CREATE OR REPLACE FUNCTION public.is_active_account() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_active_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_account() TO authenticated;

-- Student writes go through the locked functions below. A cached access token
-- belonging to a deleted user must not allow further writes or private reads.
DROP POLICY IF EXISTS "Students can manage tickets they allocated" ON public.tickets;
CREATE POLICY "Students can read tickets they allocated" ON public.tickets FOR SELECT TO authenticated
  USING (public.is_active_account() AND allocated_by = (auth.jwt() ->> 'email'));
DROP POLICY IF EXISTS "Students can read their own allocations" ON public.allocations;
CREATE POLICY "Students can read their own allocations" ON public.allocations FOR SELECT TO authenticated
  USING (public.is_active_account() AND archived_at IS NULL AND student_email = (auth.jwt() ->> 'email'));
DROP POLICY IF EXISTS "Guests can view their own ticket" ON public.tickets;
CREATE POLICY "Guests can view their own ticket" ON public.tickets FOR SELECT TO authenticated
  USING (public.is_active_account() AND guest_email = (auth.jwt() ->> 'email'));

CREATE OR REPLACE FUNCTION public.admin_set_student_allocation(p_event_id uuid, p_email text, p_quota integer, p_mode text DEFAULT 'set')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_email text := lower(btrim(p_email)); v_user uuid; v_event public.events%ROWTYPE;
  v_id uuid; v_old integer; v_used integer; v_other integer; v_total integer;
BEGIN
  IF NOT public.is_active_account() OR coalesce(public.get_user_role()::text, '') NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Acesso restrito aos organizadores.' USING ERRCODE = '42501';
  END IF;
  IF p_quota IS NULL OR p_quota < 0 OR p_mode NOT IN ('set', 'add') THEN RAISE EXCEPTION 'Cota inválida.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));
  IF NOT public.is_active_account() THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  SELECT id INTO v_user FROM auth.users WHERE lower(email) = v_email;
  IF v_user IS NULL THEN RAISE EXCEPTION 'Crie a conta do aluno antes de distribuir convites.'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_user AND role::text <> 'student') THEN
    RAISE EXCEPTION 'Este e-mail pertence a uma conta administrativa ou de scanner.';
  END IF;
  SELECT * INTO v_event FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evento não encontrado.'; END IF;
  PERFORM 1 FROM public.allocations WHERE event_id = p_event_id AND lower(btrim(student_email)) = v_email ORDER BY id FOR UPDATE;
  SELECT coalesce(sum(total_quota), 0), coalesce(sum(used_quota), 0) INTO v_old, v_used
    FROM public.allocations WHERE event_id = p_event_id AND lower(btrim(student_email)) = v_email;
  v_used := greatest(v_used, (SELECT count(*)::integer FROM public.tickets
    WHERE event_id = p_event_id AND lower(btrim(allocated_by)) = v_email AND status::text IN ('issued', 'checked_in')));
  v_total := CASE WHEN p_mode = 'add' THEN v_old + p_quota ELSE p_quota END;
  IF v_total < v_used THEN RAISE EXCEPTION 'A cota não pode ser menor que os ingressos já utilizados ou emitidos (%).', v_used; END IF;
  SELECT coalesce(sum(total_quota), 0) INTO v_other FROM public.allocations
    WHERE event_id = p_event_id AND lower(btrim(student_email)) <> v_email;
  IF v_other + v_total > v_event.estimated_graduates * coalesce(v_event.invites_per_student, 3) THEN
    RAISE EXCEPTION 'A quantidade excede a capacidade disponível do evento.';
  END IF;
  SELECT id INTO v_id FROM public.allocations WHERE event_id = p_event_id AND student_email = v_email LIMIT 1;
  -- Retire legacy case-variant duplicates without losing their reserved quota.
  UPDATE public.allocations SET total_quota = 0, used_quota = 0, archived_at = now()
    WHERE event_id = p_event_id AND lower(btrim(student_email)) = v_email AND (v_id IS NULL OR id <> v_id);
  IF v_id IS NULL THEN
    INSERT INTO public.allocations(event_id, student_email, total_quota, used_quota)
      VALUES(p_event_id, v_email, v_total, v_used) RETURNING id INTO v_id;
  ELSE
    UPDATE public.allocations SET total_quota = v_total, used_quota = v_used, archived_at = NULL WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'total_quota', v_total, 'used_quota', v_used);
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_student_ticket(p_allocation_id uuid, p_event_id uuid, p_guest_name text, p_guest_phone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_email text; v_alloc public.allocations%ROWTYPE; v_id uuid;
BEGIN
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
  IF v_email IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  IF nullif(btrim(p_guest_name), '') IS NULL THEN RAISE EXCEPTION 'Informe o nome do convidado.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));
  IF NOT public.is_active_account() THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  PERFORM 1 FROM public.events WHERE id = p_event_id FOR UPDATE;
  SELECT * INTO v_alloc FROM public.allocations WHERE id = p_allocation_id AND event_id = p_event_id
    AND lower(btrim(student_email)) = v_email AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Vínculo com o evento não encontrado.'; END IF;
  IF v_alloc.used_quota >= v_alloc.total_quota THEN RAISE EXCEPTION 'Você não possui convites disponíveis.'; END IF;
  INSERT INTO public.tickets(event_id, allocated_by, guest_name, guest_phone, status)
    VALUES(p_event_id, v_email, btrim(p_guest_name), p_guest_phone, 'issued') RETURNING id INTO v_id;
  UPDATE public.allocations SET used_quota = used_quota + 1 WHERE id = p_allocation_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_student_ticket(p_ticket_id uuid, p_allocation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_email text; v_alloc public.allocations%ROWTYPE; v_ticket public.tickets%ROWTYPE;
BEGIN
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
  IF v_email IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));
  IF NOT public.is_active_account() THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  SELECT * INTO v_alloc FROM public.allocations WHERE id = p_allocation_id AND lower(btrim(student_email)) = v_email AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cota não encontrada.'; END IF;
  PERFORM 1 FROM public.events WHERE id = v_alloc.event_id FOR UPDATE;
  SELECT * INTO v_alloc FROM public.allocations WHERE id = p_allocation_id FOR UPDATE;
  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id AND event_id = v_alloc.event_id AND lower(btrim(allocated_by)) = v_email FOR UPDATE;
  IF NOT FOUND OR v_ticket.status::text NOT IN ('issued', 'pending') THEN RAISE EXCEPTION 'Este ingresso não pode ser cancelado.'; END IF;
  UPDATE public.tickets SET status = 'revoked' WHERE id = p_ticket_id;
  UPDATE public.allocations SET used_quota = greatest(0, used_quota - 1) WHERE id = p_allocation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.return_student_quota(p_allocation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_email text; v_alloc public.allocations%ROWTYPE;
BEGIN
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
  IF v_email IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));
  IF NOT public.is_active_account() THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  SELECT * INTO v_alloc FROM public.allocations WHERE id = p_allocation_id AND lower(btrim(student_email)) = v_email AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cota não encontrada.'; END IF;
  PERFORM 1 FROM public.events WHERE id = v_alloc.event_id FOR UPDATE;
  SELECT * INTO v_alloc FROM public.allocations WHERE id = p_allocation_id FOR UPDATE;
  IF v_alloc.total_quota <= v_alloc.used_quota THEN RAISE EXCEPTION 'Você não possui convites disponíveis para devolver.'; END IF;
  UPDATE public.allocations SET total_quota = total_quota - 1 WHERE id = p_allocation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_student_account(p_email text, p_expected_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_email text := lower(btrim(p_email)); v_user uuid; v_event uuid; v_id uuid;
  v_before integer; v_consumed integer; v_returned integer := 0; v_cancelled integer := 0; v_preserved integer := 0;
BEGIN
  IF NOT public.is_active_account() OR coalesce(public.get_user_role()::text, '') NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Acesso restrito aos organizadores.' USING ERRCODE = '42501';
  END IF;
  IF nullif(v_email, '') IS NULL THEN RAISE EXCEPTION 'Informe o aluno.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));
  IF NOT public.is_active_account() THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  SELECT id INTO v_user FROM auth.users WHERE lower(email) = v_email FOR UPDATE;
  IF v_user IS NULL AND NOT EXISTS (SELECT 1 FROM public.allocations WHERE lower(btrim(student_email)) = v_email AND archived_at IS NULL) THEN
    RETURN jsonb_build_object('already_deleted', true, 'returned_quota', 0, 'cancelled_tickets', 0, 'preserved_checkins', 0);
  END IF;
  IF v_user IS DISTINCT FROM p_expected_user_id THEN RAISE EXCEPTION 'A conta mudou. Atualize a lista antes de excluir.'; END IF;
  IF v_user = auth.uid() OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_user AND role::text <> 'student') THEN
    RAISE EXCEPTION 'Contas administrativas e de scanner não podem ser excluídas nesta área.';
  END IF;
  -- Same lock order as issuance/allocation; serializes deletion with new tickets.
  PERFORM 1 FROM public.events e WHERE EXISTS (SELECT 1 FROM public.allocations a WHERE a.event_id = e.id AND lower(btrim(a.student_email)) = v_email)
    OR EXISTS (SELECT 1 FROM public.tickets t WHERE t.event_id = e.id AND lower(btrim(t.allocated_by)) = v_email) ORDER BY e.id FOR UPDATE;
  PERFORM 1 FROM public.allocations WHERE lower(btrim(student_email)) = v_email ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.tickets WHERE lower(btrim(allocated_by)) = v_email ORDER BY id FOR UPDATE;
  FOR v_event IN SELECT event_id FROM public.allocations WHERE lower(btrim(student_email)) = v_email
    UNION SELECT event_id FROM public.tickets WHERE lower(btrim(allocated_by)) = v_email LOOP
    SELECT coalesce(sum(total_quota), 0) INTO v_before FROM public.allocations WHERE event_id = v_event AND lower(btrim(student_email)) = v_email;
    SELECT count(*) INTO v_consumed FROM public.tickets WHERE event_id = v_event AND lower(btrim(allocated_by)) = v_email AND status = 'checked_in';
    v_returned := v_returned + greatest(0, v_before - v_consumed);
    v_preserved := v_preserved + v_consumed;
    SELECT id INTO v_id FROM public.allocations WHERE event_id = v_event AND lower(btrim(student_email)) = v_email ORDER BY id LIMIT 1;
    UPDATE public.allocations SET total_quota = 0, used_quota = 0, archived_at = now() WHERE event_id = v_event AND lower(btrim(student_email)) = v_email;
    IF v_id IS NOT NULL THEN
      UPDATE public.allocations SET total_quota = v_consumed, used_quota = v_consumed WHERE id = v_id;
    ELSIF v_consumed > 0 THEN
      INSERT INTO public.allocations(event_id, student_email, total_quota, used_quota, archived_at) VALUES(v_event, v_email, v_consumed, v_consumed, now());
    END IF;
  END LOOP;
  UPDATE public.tickets SET status = 'revoked' WHERE lower(btrim(allocated_by)) = v_email AND status::text IN ('issued', 'pending');
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  INSERT INTO public.student_deletions(student_email, deleted_user_id, requested_by, returned_quota, cancelled_tickets, preserved_checkins)
    VALUES(v_email, v_user, auth.uid(), v_returned, v_cancelled, v_preserved);
  -- Account, sessions and identities are removed in this transaction. A foreign-key
  -- failure (e.g. owned Storage objects) rolls back tickets, quotas and the audit row.
  DELETE FROM auth.users WHERE id = v_user;
  RETURN jsonb_build_object('returned_quota', v_returned, 'cancelled_tickets', v_cancelled, 'preserved_checkins', v_preserved);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_student_allocation(uuid,text,integer,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_student_account(text,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.issue_student_ticket(uuid,uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_student_ticket(uuid,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.return_student_quota(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_student_allocation(uuid,text,integer,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_student_account(text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.issue_student_ticket(uuid,uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_student_ticket(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.return_student_quota(uuid) TO authenticated;
COMMIT;
