-- Kiểm thử cấp phát theo phòng (32). Mọi thay đổi đều ROLLBACK.
-- Chạy sau khi 32_department_allocation.sql đã có trên database đích.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  v_user uuid; v_wh uuid; v_fy uuid; v_dept_a uuid; v_dept_b uuid; v_x uuid; v_other_order uuid;
  v_plan uuid := gen_random_uuid(); v_order uuid := gen_random_uuid(); v_plan_item uuid := gen_random_uuid();
  v_prf_a1 uuid := gen_random_uuid(); v_prf_a2 uuid := gen_random_uuid(); v_prf_b1 uuid := gen_random_uuid();
  v_pi_a1 uuid := gen_random_uuid(); v_pi_a2 uuid := gen_random_uuid(); v_pi_b1 uuid := gen_random_uuid();
  v_receipt uuid := gen_random_uuid(); v_bad_receipt uuid := gen_random_uuid();
  v_items uuid[] := ARRAY[]::uuid[]; v_bad uuid := gen_random_uuid(); v_i int;
  v_cur refcursor; v_row record; v_g1 uuid; v_g2 uuid; v_g3 uuid; v_gb uuid; v_legacy uuid;
  v_blocked boolean; v_usage record; v_msg text;
BEGIN
  SELECT id INTO v_user FROM public.users ORDER BY id LIMIT 1;
  SELECT id INTO v_wh FROM public.warehouses ORDER BY id LIMIT 1;
  SELECT id INTO v_fy FROM public.fiscal_years ORDER BY id LIMIT 1;
  SELECT id INTO v_dept_a FROM public.departments ORDER BY id LIMIT 1;
  SELECT id INTO v_dept_b FROM public.departments WHERE id<>v_dept_a ORDER BY id LIMIT 1;
  SELECT id INTO v_x FROM public.products ORDER BY id LIMIT 1;
  IF v_user IS NULL OR v_wh IS NULL OR v_fy IS NULL OR v_dept_b IS NULL OR v_x IS NULL THEN
    RAISE EXCEPTION 'Thiếu dữ liệu nền';
  END IF;

  -- Kế hoạch: phòng A có 2 PRF (2 + 2), chốt mua 3; phòng B 1 PRF (1), chốt mua 2.
  INSERT INTO public.procurement_plans(id, department_id, code, fiscal_year_id, status)
    VALUES (v_plan, v_dept_a, 'TEST-PLAN-'||substr(v_plan::text,1,8), v_fy, 'approved');
  INSERT INTO public.procurement_plan_items(id, plan_id, product_id, quantity) VALUES (v_plan_item, v_plan, v_x, 5);
  INSERT INTO public.purchase_request_forms(id, department_id, proposer_id, created_by, proposal_code, plan_id, status, created_at)
    VALUES (v_prf_a1, v_dept_a, v_user, v_user, 'T-A1-'||substr(v_prf_a1::text,1,8), v_plan, 'COMPILED', now()-interval '3 day'),
           (v_prf_a2, v_dept_a, v_user, v_user, 'T-A2-'||substr(v_prf_a2::text,1,8), v_plan, 'COMPILED', now()-interval '2 day'),
           (v_prf_b1, v_dept_b, v_user, v_user, 'T-B1-'||substr(v_prf_b1::text,1,8), v_plan, 'COMPILED', now()-interval '1 day');
  INSERT INTO public.proposal_items(id, proposal_id, product_id, proposed_quantity, approved_quantity, allocated_quantity)
    VALUES (v_pi_a1, v_prf_a1, v_x, 2, 2, 0), (v_pi_a2, v_prf_a2, v_x, 2, 2, 0), (v_pi_b1, v_prf_b1, v_x, 1, 1, 0);
  INSERT INTO public.plan_dept_lines(plan_id, plan_item_id, department_id, product_id, proposal_item_ids, requested_qty, buy_qty)
    VALUES (v_plan, v_plan_item, v_dept_a, v_x, ARRAY[v_pi_a1, v_pi_a2], 4, 3),
           (v_plan, v_plan_item, v_dept_b, v_x, ARRAY[v_pi_b1], 1, 2);

  INSERT INTO public.orders(id, plan_id, status, approval_level, created_by, order_code, total_actual_amount)
    VALUES (v_order, v_plan, 'NEW', 0, v_user, 'TEST-PO-'||substr(v_order::text,1,8), 0);
  INSERT INTO public.warehouse_receipts(id, receipt_code, receipt_type, order_id, warehouse_id, receipt_date, status)
    VALUES (v_receipt, 'TEST-R-'||substr(v_receipt::text,1,8), 'PO', v_order, v_wh, current_date, 'CONFIRMED');
  FOR v_i IN 1..7 LOOP
    v_items := array_append(v_items, gen_random_uuid());
    INSERT INTO public.items(id, product_id, barcode, status, warehouse_id, receipt_id)
      VALUES (v_items[v_i], v_x, 'TEST-X-'||v_i||'-'||substr(v_plan::text,1,8), 'IN_STOCK', v_wh, v_receipt);
  END LOOP;
  -- Tài sản cùng sản phẩm nhưng thuộc đơn khác.
  v_other_order := gen_random_uuid();
  INSERT INTO public.orders(id, plan_id, status, approval_level, created_by, order_code, total_actual_amount)
    VALUES (v_other_order, NULL, 'NEW', 0, v_user, 'TEST-PO2-'||substr(v_other_order::text,1,8), 0);
  INSERT INTO public.warehouse_receipts(id, receipt_code, receipt_type, order_id, warehouse_id, receipt_date, status)
    VALUES (v_bad_receipt, 'TEST-R2-'||substr(v_bad_receipt::text,1,8), 'PO', v_other_order, v_wh, current_date, 'CONFIRMED');
  INSERT INTO public.items(id, product_id, barcode, status, warehouse_id, receipt_id)
    VALUES (v_bad, v_x, 'TEST-BAD-'||substr(v_plan::text,1,8), 'IN_STOCK', v_wh, v_bad_receipt);

  -- 1. Phòng A lập đợt nháp 2 tài sản (nhiều PRF không giới hạn theo PRF).
  v_cur := public.ord_allocate_create_department('t1', v_order, v_dept_a, 'TEST-CP-1', v_wh, ARRAY[v_items[1], v_items[2]], NULL, v_user);
  FETCH v_cur INTO v_row; CLOSE v_cur; v_g1 := v_row."groupId";
  IF (SELECT source_plan_id FROM public.transfer_request_groups WHERE id=v_g1) IS DISTINCT FROM v_plan THEN
    RAISE EXCEPTION 'Đợt mới không lưu kế hoạch nguồn';
  END IF;
  SELECT * INTO v_usage FROM public.department_allocation_usage(v_plan, v_dept_a, v_x);
  IF v_usage.reserved<>2 THEN RAISE EXCEPTION 'Nháp không giữ slot: %', v_usage.reserved; END IF;

  -- 2. Vượt hạn mức phòng (2 giữ + 2 > 3).
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t2', v_order, v_dept_a, 'TEST-CP-2', v_wh, ARRAY[v_items[3], v_items[4]], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn vượt hạn mức'; END IF;

  -- 3. Tài sản đã nằm trong đợt nháp khác.
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t3', v_order, v_dept_b, 'TEST-CP-3', v_wh, ARRAY[v_items[1]], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn slot trùng'; END IF;

  -- 4. Tài sản sai nguồn đơn mua.
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t4', v_order, v_dept_b, 'TEST-CP-4', v_wh, ARRAY[v_bad], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn tài sản sai nguồn'; END IF;

  -- 5. Sai kho nguồn và ID trùng.
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t5', v_order, v_dept_b, 'TEST-CP-5', (SELECT id FROM public.warehouses WHERE id<>v_wh ORDER BY id LIMIT 1), ARRAY[v_items[3]], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn sai kho'; END IF;
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t5b', v_order, v_dept_b, 'TEST-CP-5B', v_wh, ARRAY[v_items[3], v_items[3]], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn ID trùng'; END IF;

  -- 6. Hai đợt nháp của cùng phòng dùng chung hạn mức.
  v_cur := public.ord_allocate_create_department('t6', v_order, v_dept_a, 'TEST-CP-L', v_wh, ARRAY[v_items[5]], NULL, v_user);
  FETCH v_cur INTO v_row; CLOSE v_cur; v_legacy := v_row."groupId";
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t6b', v_order, v_dept_a, 'TEST-CP-6', v_wh, ARRAY[v_items[6]], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Đợt nháp khác không được tính vào hạn mức phòng'; END IF;

  -- 7. Hủy nháp giải phóng slot.
  v_cur := public.ord_allocate_cancel('t7', v_legacy, 'test', v_user); CLOSE v_cur;
  v_cur := public.ord_allocate_create_department('t7b', v_order, v_dept_a, 'TEST-CP-7', v_wh, ARRAY[v_items[6]], NULL, v_user);
  FETCH v_cur INTO v_row; CLOSE v_cur; v_g3 := v_row."groupId";

  -- 8. Duyệt xuất và nhận từng phần, phân bổ PRF theo thứ tự tạo.
  v_cur := public.ord_allocate_approve_out('t8', v_g1, v_user); CLOSE v_cur;
  IF (SELECT status FROM public.items WHERE id=v_items[1])<>'IN_TRANSIT' THEN RAISE EXCEPTION 'Duyệt xuất lỗi'; END IF;
  v_cur := public.ord_allocate_receive('t9', v_g1, v_dept_a,
    jsonb_build_array(jsonb_build_object('itemId', v_items[1], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  IF (SELECT status FROM public.transfer_request_groups WHERE id=v_g1)<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Nhận một phần đóng đợt'; END IF;
  IF (SELECT allocated_quantity FROM public.proposal_items WHERE id=v_pi_a1)<>1 THEN RAISE EXCEPTION 'Không phân bổ PRF đầu'; END IF;
  v_cur := public.ord_allocate_receive('t10', v_g1, v_dept_a,
    jsonb_build_array(jsonb_build_object('itemId', v_items[2], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  IF (SELECT status FROM public.transfer_request_groups WHERE id=v_g1)<>'COMPLETED' THEN RAISE EXCEPTION 'Nhận đủ không đóng đợt'; END IF;
  IF (SELECT status FROM public.purchase_request_forms WHERE id=v_prf_a1)<>'FULFILLED' THEN RAISE EXCEPTION 'PRF đầu chưa FULFILLED'; END IF;
  IF (SELECT status FROM public.purchase_request_forms WHERE id=v_prf_a2)='FULFILLED' THEN RAISE EXCEPTION 'PRF sau bị FULFILLED sai'; END IF;

  -- Gọi lại phân bổ không ghi nhận hai lần.
  PERFORM public.department_allocate_received((SELECT id FROM public.item_requests WHERE request_group_id=v_g1 AND item_id=v_items[1]));
  IF (SELECT sum(allocated_quantity) FROM public.proposal_items WHERE id IN (v_pi_a1, v_pi_a2))<>2 THEN
    RAISE EXCEPTION 'Phân bổ bị ghi nhận hai lần';
  END IF;

  v_cur := public.ord_allocate_approve_out('t11', v_g3, v_user); CLOSE v_cur;
  v_cur := public.ord_allocate_receive('t12', v_g3, v_dept_a,
    jsonb_build_array(jsonb_build_object('itemId', v_items[6], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  IF (SELECT allocated_quantity FROM public.proposal_items WHERE id=v_pi_a2)<>1 THEN RAISE EXCEPTION 'Không phân bổ PRF thứ hai'; END IF;
  SELECT * INTO v_usage FROM public.department_allocation_usage(v_plan, v_dept_a, v_x);
  IF v_usage.received<>3 OR v_usage.sent<>0 OR v_usage.reserved<>0 THEN
    RAISE EXCEPTION 'Số dùng phòng A sai: % % %', v_usage.received, v_usage.sent, v_usage.reserved;
  END IF;
  v_blocked := false;
  BEGIN
    v_cur := public.ord_allocate_create_department('t13', v_order, v_dept_a, 'TEST-CP-13', v_wh, ARRAY[v_items[7]], NULL, v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Không chặn khi phòng A đã nhận đủ'; END IF;

  -- 9. Phòng B: số chốt (2) > PRF (1); hủy đợt đang giao qua đối soát hoàn trả.
  v_cur := public.ord_allocate_create_department('t14', v_order, v_dept_b, 'TEST-CP-14', v_wh, ARRAY[v_items[3], v_items[4]], NULL, v_user);
  FETCH v_cur INTO v_row; CLOSE v_cur; v_gb := v_row."groupId";
  v_cur := public.ord_allocate_approve_out('t15', v_gb, v_user); CLOSE v_cur;
  v_blocked := false;
  BEGIN v_cur := public.ord_allocate_cancel('t16', v_gb, 'test', v_user); CLOSE v_cur;
  EXCEPTION WHEN others THEN v_blocked := true; RAISE NOTICE 'chặn: %', SQLERRM; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Hủy đợt đang giao không cần đối soát'; END IF;
  v_cur := public.ord_allocate_receive('t17', v_gb, v_dept_b,
    jsonb_build_array(jsonb_build_object('itemId', v_items[3], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  PERFORM public.wr_reconcile_allocation_return(v_gb, jsonb_build_array(v_items[4]), 'BB test', v_user);
  IF (SELECT status FROM public.transfer_request_groups WHERE id=v_gb)<>'COMPLETED' THEN RAISE EXCEPTION 'Đối soát không đóng đợt'; END IF;
  SELECT * INTO v_usage FROM public.department_allocation_usage(v_plan, v_dept_b, v_x);
  IF v_usage.received<>1 OR v_usage.sent<>0 THEN RAISE EXCEPTION 'Đã nhận phải còn tính sau hủy'; END IF;
  v_cur := public.ord_allocate_create_department('t18', v_order, v_dept_b, 'TEST-CP-18', v_wh, ARRAY[v_items[4]], NULL, v_user);
  FETCH v_cur INTO v_row; CLOSE v_cur; v_gb := v_row."groupId";
  v_cur := public.ord_allocate_approve_out('t19', v_gb, v_user); CLOSE v_cur;
  v_cur := public.ord_allocate_receive('t20', v_gb, v_dept_b,
    jsonb_build_array(jsonb_build_object('itemId', v_items[4], 'targetWarehouseId', v_wh)), v_user); CLOSE v_cur;
  IF (SELECT allocated_quantity FROM public.proposal_items WHERE id=v_pi_b1)<>1 THEN RAISE EXCEPTION 'PRF B vượt nhu cầu'; END IF;
  IF (SELECT count(*) FROM public.department_allocation_attributions a JOIN public.item_requests ir ON ir.id=a.item_request_id
      WHERE ir.request_group_id=v_gb AND a.proposal_item_id IS NULL)<>1 THEN RAISE EXCEPTION 'Thiếu attribution NULL'; END IF;
  SELECT * INTO v_usage FROM public.department_allocation_usage(v_plan, v_dept_b, v_x);
  IF v_usage.received<>2 THEN RAISE EXCEPTION 'Phòng B nhận phải là 2: %', v_usage.received; END IF;
  RAISE NOTICE 'department-allocation: OK';
END $$;
ROLLBACK;
