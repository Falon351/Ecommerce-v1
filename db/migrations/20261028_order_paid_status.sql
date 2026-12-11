-- Keep every existing order and status; only extend the allowed values.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'orders'::regclass
      AND conname = 'orders_status_check'
      AND position('''Pagado''' in pg_get_constraintdef(oid)) > 0
  ) THEN
    RETURN;
  END IF;
  ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
  ALTER TABLE orders ADD CONSTRAINT orders_status_check
    CHECK (status IN ('Pendiente','Contactado','Confirmado','Pagado','Cancelado'));
END $$;
