-- Kiểm thử cấp phát theo nhu cầu (33). Mọi thay đổi đều ROLLBACK.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  v_user uuid; v_wh uuid; v_wh2 uuid; v_dept uuid; v_x uuid; v_items uuid[] := ARRAY[]::uuid[]; v_i int;
  v_r1 uuid := gen_random_uuid(); v_r2 uuid := gen_random_uuid(); v_r3 uuid := gen_random_uuid(); v_r4 uuid := gen_random_uuid();
  v_res jsonb; v_g1 uuid; v_ga uuid; v_gb uuid; v_cur refcursor; v_blocked boolean;
BEGIN
  SELECT id INTO v_user FROM public.users ORDER BY id LIMIT 1;
  SELECT id INTO v_wh FROM public.warehouses ORDER BY id LIMIT 1;
  SELECT id INTO v_wh2 FROM public.warehouses WHERE id<>v_wh ORDER BY id LIMIT 1;
  SELECT id INTO v_dept FROM public.departments ORDER BY id LIMIT 1;
  SELECT id INTO v_x FROM public.products ORDER BY id LIMIT 1;
  IF v_wh2 IS NULL THEN RAISE EXCEPTION 'Cần ít nhất 2 kho để kiểm thử'; END IF;
  FOR v_i IN 1..6 LOOP
    v_items := array_append(v_items, gen_random_uuid());
    INSERT INTO public.items(id, product_id, barcode, status, warehouse_id)
      VALUES (v_items[v_i], v_x, 'TEST-ATR-'||v_i||'-'||substr(v_r1::text,1,8), 'IN_STOCK', CASE WHEN v_i<=4 THEN v_wh ELSE v_wh2 END);
  END LOOP;
  INSERT INTO public.asset_transfer_requests(id, code, requested_by, department_id, reason, requested_items)
  VALUES (v_r1, '#T1'||substr(v_r1::text,1,6), v_user, v_dept, 'test', '[{"assetName":"Máy tính","quantity":2}]'),
         (v_r2, '#T2'||substr(v_r2::text,1,6), v_user, v_dept, 'test', '[{"assetName":"Máy tính","quantity":1}]'),
         (v_r3, '#T3'||substr(v_r3::text,1,6), v_user, v_dept, 'test', '[{"assetName":"Máy tính","quantity":1}]'),
         (v_r4, '#T4'||substr(v_r4::text,1,6), v_user, v_dept, 'test', '[{"assetName":"Máy tính","quantity":2},{"assetName":"Máy in","quantity":1}]');

  -- 1. Đề xuất 2 tài sản cùng kho → 1 đợt nháp, giữ chỗ.
  v_res := public.atr_propose(v_r1, jsonb_build_array(
    jsonb_build_object('itemId', v_items[1], 'needIndex', 0), jsonb_build_object('itemId', v_items[2], 'needIndex', 0)), 'Có sẵn', v_user);
  IF (v_res->>'groups')::int<>1 THEN RAISE EXCEPTION 'Cùng kho phải là 1 đợt'; END IF;
  v_g1 := (v_res->'groupIds'->>0)::uuid;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r1)<>'PROPOSED' THEN RAISE EXCEPTION 'Không chuyển PROPOSED'; END IF;

  -- 2. Vượt số lượng yêu cầu.
  v_blocked := false;
  BEGIN PERFORM public.atr_propose(v_r1, jsonb_build_array(
    jsonb_build_object('itemId', v_items[1], 'needIndex', 0), jsonb_build_object('itemId', v_items[2], 'needIndex', 0),
    jsonb_build_object('itemId', v_items[3], 'needIndex', 0)), NULL, v_user);
  EXCEPTION WHEN others THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn vượt số lượng'; END IF;

  -- 3. Phản hồi phải có nội dung; phản hồi → COUNTERED.
  v_blocked := false;
  BEGIN PERFORM public.atr_respond(v_r1, false, '', v_user); EXCEPTION WHEN others THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Phản hồi rỗng không bị chặn'; END IF;
  PERFORM public.atr_respond(v_r1, false, 'Chỉ cần 1 máy trước', v_user);
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r1)<>'COUNTERED' THEN RAISE EXCEPTION 'Không chuyển COUNTERED'; END IF;

  -- 4. Sửa đề xuất còn 1 tài sản; dòng cũ hủy, dùng lại đợt nháp cùng kho.
  v_res := public.atr_propose(v_r1, jsonb_build_array(jsonb_build_object('itemId', v_items[1], 'needIndex', 0)), NULL, v_user);
  IF (v_res->'groupIds'->>0)::uuid<>v_g1 THEN RAISE EXCEPTION 'Không dùng lại đợt nháp cùng kho'; END IF;
  IF (SELECT count(*) FROM public.item_requests WHERE request_group_id=v_g1 AND line_status='PENDING')<>1 THEN
    RAISE EXCEPTION 'Sửa đề xuất không thay dòng';
  END IF;

  -- 5. Tài sản đang giữ không đề xuất cho yêu cầu khác được; tài sản vừa trả thì được.
  v_blocked := false;
  BEGIN PERFORM public.atr_propose(v_r2, jsonb_build_array(jsonb_build_object('itemId', v_items[1], 'needIndex', 0)), NULL, v_user);
  EXCEPTION WHEN others THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn slot trùng'; END IF;
  PERFORM public.atr_propose(v_r2, jsonb_build_array(jsonb_build_object('itemId', v_items[2], 'needIndex', 0)), NULL, v_user);

  -- 6. Chưa đồng ý thì không duyệt xuất được.
  v_blocked := false;
  BEGIN v_cur := public.ord_allocate_approve_out('a1', v_g1, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Duyệt xuất khi phòng chưa đồng ý'; END IF;

  -- 7-9. Đồng ý → duyệt xuất → nhận → yêu cầu tự đóng.
  PERFORM public.atr_respond(v_r1, true, NULL, v_user);
  IF (SELECT status FROM public.transfer_request_groups WHERE id=v_g1)<>'READY_TO_EXPORT' THEN RAISE EXCEPTION 'Đợt chưa READY_TO_EXPORT'; END IF;
  v_cur := public.ord_allocate_approve_out('a2', v_g1, v_user); CLOSE v_cur;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r1)<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Yêu cầu chưa IN_PROGRESS'; END IF;
  v_cur := public.ord_allocate_receive('a3', v_g1, v_dept,
    jsonb_build_array(jsonb_build_object('itemId', v_items[1], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r1)<>'CLOSED' THEN RAISE EXCEPTION 'Yêu cầu không tự đóng'; END IF;
  IF (SELECT unmet_note FROM public.asset_transfer_requests WHERE id=v_r1) NOT LIKE 'Đã cấp 1/2%' THEN RAISE EXCEPTION 'Thiếu ghi chú không đáp ứng'; END IF;

  -- 10. QTCSVC không đáp ứng: trả slot, đóng yêu cầu.
  PERFORM public.atr_finish(v_r2, 'CLOSED', 'Kho hết hàng', v_user);
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r2)<>'CLOSED' THEN RAISE EXCEPTION 'Không đóng được'; END IF;
  IF EXISTS (SELECT 1 FROM public.item_requests ir JOIN public.transfer_request_groups g ON g.id=ir.request_group_id
      WHERE g.asset_transfer_request_id=v_r2 AND ir.line_status='PENDING') THEN RAISE EXCEPTION 'Slot chưa được trả'; END IF;

  -- 11. Hủy đợt nháp duy nhất từ màn cấp phát → yêu cầu quay về chờ đề xuất.
  v_res := public.atr_propose(v_r3, jsonb_build_array(jsonb_build_object('itemId', v_items[2], 'needIndex', 0)), NULL, v_user);
  v_cur := public.ord_allocate_cancel('a4', (v_res->'groupIds'->>0)::uuid, 'test', v_user); CLOSE v_cur;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r3)<>'PENDING_REVIEW' THEN RAISE EXCEPTION 'Yêu cầu không quay về chờ đề xuất'; END IF;

  -- 12. Cấp phát chung không lấy được tài sản đang giữ.
  PERFORM public.atr_propose(v_r3, jsonb_build_array(jsonb_build_object('itemId', v_items[3], 'needIndex', 0)), NULL, v_user);
  v_blocked := false;
  BEGIN
    WITH g AS (INSERT INTO public.transfer_request_groups(id, code, transfer_type, from_warehouse_id, status, requested_by)
      VALUES (gen_random_uuid(), 'TEST-GEN', 'WAREHOUSE_ALLOCATION', v_wh, 'IN_PROGRESS', v_user) RETURNING id)
    INSERT INTO public.item_requests(id, item_id, request_type, requested_by, request_group_id, request_date,
      from_warehouse_id, target_warehouse_id, status, line_status)
    SELECT gen_random_uuid(), v_items[3], 'TRANSFER', v_user, g.id, now(), v_wh, v_wh, 'PENDING', 'SENT' FROM g;
  EXCEPTION WHEN others THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Cấp phát chung lấy được tài sản đang giữ'; END IF;

  -- 13. Nhiều kho: 1 yêu cầu → 2 đợt cấp phát; đóng khi đợt cuối kết thúc.
  v_res := public.atr_propose(v_r4, jsonb_build_array(
    jsonb_build_object('itemId', v_items[4], 'needIndex', 0), jsonb_build_object('itemId', v_items[5], 'needIndex', 0),
    jsonb_build_object('itemId', v_items[6], 'needIndex', 1)), NULL, v_user);
  IF (v_res->>'groups')::int<>2 THEN RAISE EXCEPTION 'Hai kho phải tạo 2 đợt'; END IF;
  SELECT id INTO v_ga FROM public.transfer_request_groups WHERE asset_transfer_request_id=v_r4 AND from_warehouse_id=v_wh AND status='DRAFT';
  SELECT id INTO v_gb FROM public.transfer_request_groups WHERE asset_transfer_request_id=v_r4 AND from_warehouse_id=v_wh2 AND status='DRAFT';
  IF (SELECT count(*) FROM public.item_requests WHERE request_group_id=v_gb AND line_status='PENDING')<>2 THEN RAISE EXCEPTION 'Đợt kho 2 sai số dòng'; END IF;
  -- Sửa đề xuất bỏ kho 2 → đợt kho 2 bị hủy, yêu cầu vẫn PROPOSED.
  PERFORM public.atr_propose(v_r4, jsonb_build_array(jsonb_build_object('itemId', v_items[4], 'needIndex', 0)), NULL, v_user);
  IF (SELECT status FROM public.transfer_request_groups WHERE id=v_gb)<>'CANCELLED' THEN RAISE EXCEPTION 'Đợt kho bỏ không bị hủy'; END IF;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r4)<>'PROPOSED' THEN RAISE EXCEPTION 'Yêu cầu đổi trạng thái sai khi sửa'; END IF;
  -- Đề xuất lại 2 kho, đồng ý: cả hai đợt chờ duyệt xuất.
  v_res := public.atr_propose(v_r4, jsonb_build_array(
    jsonb_build_object('itemId', v_items[4], 'needIndex', 0), jsonb_build_object('itemId', v_items[5], 'needIndex', 0),
    jsonb_build_object('itemId', v_items[6], 'needIndex', 1)), NULL, v_user);
  SELECT id INTO v_gb FROM public.transfer_request_groups WHERE asset_transfer_request_id=v_r4 AND from_warehouse_id=v_wh2 AND status='DRAFT';
  PERFORM public.atr_respond(v_r4, true, NULL, v_user);
  IF (SELECT count(*) FROM public.transfer_request_groups WHERE asset_transfer_request_id=v_r4 AND status='READY_TO_EXPORT')<>2 THEN
    RAISE EXCEPTION 'Đồng ý phải chuyển mọi đợt sang chờ duyệt xuất';
  END IF;
  -- Kho 1 xuất và nhận xong: yêu cầu chưa đóng vì kho 2 còn mở.
  v_cur := public.ord_allocate_approve_out('a5', v_ga, v_user); CLOSE v_cur;
  v_cur := public.ord_allocate_receive('a6', v_ga, v_dept,
    jsonb_build_array(jsonb_build_object('itemId', v_items[4], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r4)<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Đóng sớm khi còn đợt khác'; END IF;
  -- Kho 2 bị hủy trước khi xuất → yêu cầu đóng, ghi phần không đáp ứng.
  v_cur := public.ord_allocate_cancel('a7', v_gb, 'Kho 2 hỏng hàng', v_user); CLOSE v_cur;
  IF (SELECT status FROM public.asset_transfer_requests WHERE id=v_r4)<>'CLOSED' THEN RAISE EXCEPTION 'Không đóng khi đợt cuối kết thúc'; END IF;
  IF (SELECT unmet_note FROM public.asset_transfer_requests WHERE id=v_r4) NOT LIKE 'Đã cấp 1/3%' THEN RAISE EXCEPTION 'Tổng kết nhiều đợt sai'; END IF;
  RAISE NOTICE 'asset-request-allocation: OK';
END $$;
ROLLBACK;
