-- ════════════════════════════════════════════════════════════════════════
-- Razorpay webhooks: find the school of an order without FORCE'd RLS.
--
-- fees_resolve_gateway_order() used to read fee_payments directly. That table
-- has FORCE ROW LEVEL SECURITY, so the SECURITY DEFINER function only saw rows
-- when the schema owner was a superuser (as in the Docker image). On a managed
-- database where the owner is an ordinary role it found nothing and every
-- webhook was ignored.
--
-- Following the auth_resolve_session pattern, the lookup now reads a narrow
-- table (order id -> school id) that has RLS ENABLED but not FORCED. The
-- runtime role gets no privileges on it at all; a SECURITY DEFINER trigger on
-- fee_payments keeps it filled.
-- ════════════════════════════════════════════════════════════════════════
CREATE TABLE fee_gateway_orders (
  gateway_order_id text PRIMARY KEY,
  school_id uuid NOT NULL,
  CONSTRAINT fee_gateway_orders_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE fee_gateway_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE fee_gateway_orders FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON TABLE fee_gateway_orders FROM erp_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION fees_track_gateway_order() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.gateway_order_id IS NOT NULL THEN
    INSERT INTO fee_gateway_orders (gateway_order_id, school_id)
    VALUES (NEW.gateway_order_id, NEW.school_id)
    ON CONFLICT (gateway_order_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fees_track_gateway_order() FROM PUBLIC;

CREATE TRIGGER fee_payments_track_gateway_order
  AFTER INSERT OR UPDATE OF gateway_order_id ON fee_payments
  FOR EACH ROW EXECUTE FUNCTION fees_track_gateway_order();

-- Backfill one school at a time under that school's tenant, so it also works
-- when the owner is not a superuser (FORCE'd RLS then applies to it too).
DO $$
DECLARE s uuid;
BEGIN
  FOR s IN SELECT id FROM schools LOOP
    PERFORM set_config('app.current_school_id', s::text, true);
    INSERT INTO fee_gateway_orders (gateway_order_id, school_id)
    SELECT DISTINCT ON (gateway_order_id) gateway_order_id, school_id
    FROM fee_payments WHERE gateway_order_id IS NOT NULL AND school_id = s
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.current_school_id', '', true);
END $$;

CREATE OR REPLACE FUNCTION fees_resolve_gateway_order(p_order_id text)
RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT school_id FROM fee_gateway_orders WHERE gateway_order_id = p_order_id
$$;
