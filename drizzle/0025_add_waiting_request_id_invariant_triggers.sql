CREATE TRIGGER items_waiting_request_id_insert_guard
BEFORE INSERT ON items
WHEN (NEW.status = '対応待ち' AND NEW.waiting_request_id IS NULL)
  OR (NEW.status IS NOT '対応待ち' AND NEW.waiting_request_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'items: waiting_request_id は status=対応待ち のときだけ保持できます');
END;
--> statement-breakpoint
CREATE TRIGGER items_waiting_request_id_update_guard
BEFORE UPDATE OF status, waiting_request_id ON items
WHEN (NEW.status = '対応待ち' AND NEW.waiting_request_id IS NULL)
  OR (NEW.status IS NOT '対応待ち' AND NEW.waiting_request_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'items: waiting_request_id は status=対応待ち のときだけ保持できます');
END;
