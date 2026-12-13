-- Integration test against a disposable/local database only. All changes roll back.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE v_user uuid; v_wh uuid; v_product uuid; v_r uuid; v_line uuid;
  v_order uuid; v_source uuid; v_recovery uuid; v_plan uuid; v_prf uuid;
  v_asset uuid; v_asset2 uuid; v_release uuid; v_group uuid; v_group2 uuid; v_blocked boolean;
  v_result jsonb; v_count int;
BEGIN
  SELECT id INTO v_user FROM public.users ORDER BY id LIMIT 1;
  SELECT id INTO v_wh FROM public.warehouses ORDER BY id LIMIT 1;
  SELECT id INTO v_product FROM public.products ORDER BY id LIMIT 1;
  IF v_user IS NULL OR v_wh IS NULL OR v_product IS NULL THEN RAISE EXCEPTION 'Dev fixtures missing'; END IF;

  -- A submitted receipt with zero accepted goods is still confirmed, without assets.
  v_r:=gen_random_uuid(); v_line:=gen_random_uuid();
  INSERT INTO public.warehouse_receipts(id,receipt_code,receipt_type,warehouse_id,receipt_date,total_quantity,status,created_at,updated_at)
  VALUES(v_r,'TEST-ZERO-'||substr(v_r::text,1,8),'DONATION',v_wh,current_date,1,'DRAFT',now(),now());
  INSERT INTO public.warehouse_receipt_items(id,receipt_id,product_id,product_name,quantity_ordered,quantity_received,created_at)
  VALUES(v_line,v_r,v_product,'Test asset',1,1,now());
  PERFORM public.wr_submit(v_r,v_user);
  IF (SELECT status FROM public.warehouse_receipts WHERE id=v_r)<>'PENDING' THEN RAISE EXCEPTION 'Submit failed'; END IF;
  PERFORM public.wr_review(v_r,v_user,jsonb_build_array(jsonb_build_object(
    'lineId',v_line,'declared',1,'counted',0,'accepted',0,'purpose','NORMAL','assetCodes','[]'::jsonb)));
  v_result:=public.wr_approve(v_r,v_user);
  IF v_result->>'status'<>'CONFIRMED' OR (v_result->>'itemsCreated')::int<>0 THEN RAISE EXCEPTION 'Zero acceptance failed'; END IF;
  SELECT count(*) INTO v_count FROM public.items WHERE receipt_id=v_r;
  IF v_count<>0 THEN RAISE EXCEPTION 'Zero acceptance created assets'; END IF;

  -- Nonconforming goods enter quarantine, then require a return record.
  v_r:=gen_random_uuid(); v_line:=gen_random_uuid();
  INSERT INTO public.warehouse_receipts(id,receipt_code,receipt_type,warehouse_id,receipt_date,total_quantity,status,created_at,updated_at)
  VALUES(v_r,'TEST-REJECT-'||substr(v_r::text,1,8),'DONATION',v_wh,current_date,1,'DRAFT',now(),now());
  INSERT INTO public.warehouse_receipt_items(id,receipt_id,product_id,product_name,quantity_ordered,quantity_received,created_at)
  VALUES(v_line,v_r,v_product,'Test asset',1,1,now());
  PERFORM public.wr_submit(v_r,v_user);
  PERFORM public.wr_review(v_r,v_user,jsonb_build_array(jsonb_build_object(
    'lineId',v_line,'declared',1,'counted',1,'accepted',0,'purpose','NORMAL',
    'inspectionNote','Damaged','rejectedLocation','Quarantine A','assetCodes','[]'::jsonb)));
  PERFORM public.wr_approve(v_r,v_user);
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_rejected_goods WHERE receipt_item_id=v_line AND status='QUARANTINED') THEN
    RAISE EXCEPTION 'Quarantine failed';
  END IF;
  PERFORM public.wr_rejected_return(
    (SELECT id FROM public.warehouse_rejected_goods WHERE receipt_item_id=v_line),
    v_user,'Đại diện nhà cung cấp','Giấy giới thiệu NCC','BB-TEST-01');
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_rejected_goods WHERE receipt_item_id=v_line AND status='RETURNED') THEN
    RAISE EXCEPTION 'Return failed';
  END IF;

  -- A good asset is created only at final approval and tied to its exact line.
  v_r:=gen_random_uuid(); v_line:=gen_random_uuid();
  INSERT INTO public.warehouse_receipts(id,receipt_code,receipt_type,warehouse_id,receipt_date,total_quantity,status,created_at,updated_at)
  VALUES(v_r,'TEST-GOOD-'||substr(v_r::text,1,8),'DONATION',v_wh,current_date,1,'DRAFT',now(),now());
  INSERT INTO public.warehouse_receipt_items(id,receipt_id,product_id,product_name,quantity_ordered,quantity_received,created_at)
  VALUES(v_line,v_r,v_product,'Test asset',1,1,now());
  PERFORM public.wr_submit(v_r,v_user);
  PERFORM public.wr_review(v_r,v_user,jsonb_build_array(jsonb_build_object(
    'lineId',v_line,'declared',1,'counted',1,'accepted',1,'purpose','NORMAL',
    'assetCodes',jsonb_build_array('TEST-'||substr(v_r::text,1,8)),
    'supplierSerials',jsonb_build_array('SN-TEST'))));
  IF EXISTS (SELECT 1 FROM public.items WHERE receipt_id=v_r) THEN RAISE EXCEPTION 'Asset created before approval'; END IF;
  PERFORM public.wr_approve(v_r,v_user);
  IF NOT EXISTS (SELECT 1 FROM public.items WHERE receipt_item_id=v_line AND supplier_serial='SN-TEST') THEN
    RAISE EXCEPTION 'Asset line mapping failed';
  END IF;

  -- One ordinary delivery is short; a later delivery explicitly recovers that shortage.
  v_order:=gen_random_uuid();
  INSERT INTO public.orders(id,proposal_id,supplier_id,total_actual_amount,status,approval_level,created_by,created_at,updated_at,order_code)
  SELECT v_order,proposal_id,supplier_id,total_actual_amount,'PARTIAL',approval_level,created_by,now(),now(),
    'TEST-PO-'||substr(v_order::text,1,8)
  FROM public.orders WHERE proposal_id IS NOT NULL LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'PO fixture missing'; END IF;
  SELECT product_id INTO v_product FROM public.proposal_items p
  JOIN public.orders o ON o.proposal_id=p.proposal_id WHERE o.id=v_order
  AND COALESCE(p.approved_quantity,p.proposed_quantity)>=2 LIMIT 1;
  v_r:=gen_random_uuid(); v_source:=gen_random_uuid();
  INSERT INTO public.warehouse_receipts(id,receipt_code,receipt_type,order_id,warehouse_id,receipt_date,total_quantity,status,created_at,updated_at)
  VALUES(v_r,'TEST-SHORT-'||substr(v_r::text,1,8),'PO',v_order,v_wh,current_date,2,'DRAFT',now(),now());
  INSERT INTO public.warehouse_receipt_items(id,receipt_id,product_id,product_name,quantity_ordered,quantity_received,created_at)
  VALUES(v_source,v_r,v_product,'Test asset',2,2,now());
  PERFORM public.wr_submit(v_r,v_user);
  PERFORM public.wr_review(v_r,v_user,jsonb_build_array(jsonb_build_object(
    'lineId',v_source,'declared',2,'counted',1,'accepted',1,'purpose','NORMAL','assetCodes','[]'::jsonb)));
  PERFORM public.wr_approve(v_r,v_user);
  IF (SELECT quantity_declared-quantity_counted FROM public.warehouse_receipt_items WHERE id=v_source)<>1 THEN
    RAISE EXCEPTION 'Shortage not recorded';
  END IF;
  v_r:=gen_random_uuid(); v_recovery:=gen_random_uuid();
  INSERT INTO public.warehouse_receipts(id,receipt_code,receipt_type,order_id,warehouse_id,receipt_date,total_quantity,status,created_at,updated_at)
  VALUES(v_r,'TEST-RECOVER-'||substr(v_r::text,1,8),'PO',v_order,v_wh,current_date,1,'DRAFT',now(),now());
  INSERT INTO public.warehouse_receipt_items(id,receipt_id,product_id,product_name,quantity_ordered,quantity_received,created_at)
  VALUES(v_recovery,v_r,v_product,'Test asset',2,1,now());
  PERFORM public.wr_submit(v_r,v_user);
  PERFORM public.wr_review(v_r,v_user,jsonb_build_array(jsonb_build_object(
    'lineId',v_recovery,'declared',1,'counted',1,'accepted',1,'purpose','SHORTFALL_RECOVERY',
    'shortfallSourceItemId',v_source,'assetCodes','[]'::jsonb)));
  PERFORM public.wr_approve(v_r,v_user);
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_receipt_shortfall_events
    WHERE source_item_id=v_source AND recovery_item_id=v_recovery AND quantity=1) THEN
    RAISE EXCEPTION 'Shortage recovery not linked';
  END IF;

  -- Release one unused asset from a plan, then reject PRF allocation of that asset.
  SELECT id INTO v_plan FROM public.procurement_plans LIMIT 1;
  SELECT id INTO v_prf FROM public.purchase_request_forms LIMIT 1;
  SELECT a.id INTO v_asset FROM public.items a JOIN public.warehouse_receipts r ON r.id=a.receipt_id
    WHERE r.status='CONFIRMED' AND r.order_id IS NOT NULL AND a.status='IN_STOCK'
      AND a.product_id IN (SELECT product_id FROM public.proposal_items WHERE proposal_id=v_prf)
    LIMIT 1;
  IF v_plan IS NULL OR v_prf IS NULL OR v_asset IS NULL THEN RAISE EXCEPTION 'Allocation fixtures missing'; END IF;
  UPDATE public.purchase_request_forms SET plan_id=v_plan WHERE id=v_prf;
  UPDATE public.orders SET plan_id=v_plan WHERE id=(SELECT order_id FROM public.warehouse_receipts WHERE id=(SELECT receipt_id FROM public.items WHERE id=v_asset));
  v_result:=public.wr_request_need_release(v_prf,(SELECT product_id FROM public.items WHERE id=v_asset),1,'Reduced need',v_user);
  v_release:=(v_result->>'id')::uuid;
  PERFORM public.wr_approve_need_release(v_release,jsonb_build_array(v_asset),v_user);
  IF NOT EXISTS (SELECT 1 FROM public.items WHERE id=v_asset AND released_for_general_use) THEN
    RAISE EXCEPTION 'Released asset not marked';
  END IF;
  v_group:=gen_random_uuid();
  INSERT INTO public.transfer_request_groups(id,code,requested_by,status,created_at,updated_at,
    transfer_type,from_warehouse_id,source_prf_id)
  VALUES(v_group,'TEST-ALLOC-'||substr(v_group::text,1,8),v_user,'DRAFT',now(),now(),
    'WAREHOUSE_ALLOCATION',(SELECT warehouse_id FROM public.items WHERE id=v_asset),v_prf);
  v_blocked:=false;
  BEGIN
    INSERT INTO public.item_requests(id,item_id,request_type,requested_by,request_group_id,
      request_date,from_warehouse_id,target_warehouse_id,status,line_status,created_at,updated_at)
    SELECT gen_random_uuid(),v_asset,'TRANSFER',v_user,v_group,now(),warehouse_id,warehouse_id,
      'PENDING','PENDING',now(),now() FROM public.items WHERE id=v_asset;
  EXCEPTION WHEN OTHERS THEN v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Released asset was allocatable'; END IF;

  -- Two drafts may exist, but only one can be sent when the PRF has one unit left.
  SELECT a.product_id INTO v_product FROM public.items a JOIN public.warehouse_receipts r ON r.id=a.receipt_id
    WHERE r.order_id IS NOT NULL AND a.status='IN_STOCK' AND NOT a.released_for_general_use
      AND a.product_id IN (SELECT product_id FROM public.proposal_items WHERE proposal_id=v_prf)
    GROUP BY a.product_id HAVING count(*)>=2 LIMIT 1;
  SELECT a.id INTO v_asset FROM public.items a JOIN public.warehouse_receipts r ON r.id=a.receipt_id
    WHERE r.order_id IS NOT NULL AND a.status='IN_STOCK' AND NOT a.released_for_general_use AND a.product_id=v_product LIMIT 1;
  SELECT a.id INTO v_asset2 FROM public.items a JOIN public.warehouse_receipts r ON r.id=a.receipt_id
    WHERE r.order_id IS NOT NULL AND a.status='IN_STOCK' AND NOT a.released_for_general_use
      AND a.product_id=v_product AND a.id<>v_asset LIMIT 1;
  UPDATE public.orders SET plan_id=v_plan WHERE id IN (
    SELECT r.order_id FROM public.items a JOIN public.warehouse_receipts r ON r.id=a.receipt_id
    WHERE a.id IN (v_asset,v_asset2));
  UPDATE public.proposal_items SET approved_quantity=1,allocated_quantity=0
    WHERE proposal_id=v_prf AND product_id=v_product;
  v_group:=gen_random_uuid(); v_group2:=gen_random_uuid();
  INSERT INTO public.transfer_request_groups(id,code,requested_by,status,created_at,updated_at,
    transfer_type,from_warehouse_id,source_prf_id)
  SELECT v_group,'TEST-ALLOC-'||substr(v_group::text,1,8),v_user,'DRAFT',now(),now(),
    'WAREHOUSE_ALLOCATION',warehouse_id,v_prf FROM public.items WHERE id=v_asset;
  INSERT INTO public.transfer_request_groups(id,code,requested_by,status,created_at,updated_at,
    transfer_type,from_warehouse_id,source_prf_id)
  SELECT v_group2,'TEST-ALLOC-'||substr(v_group2::text,1,8),v_user,'DRAFT',now(),now(),
    'WAREHOUSE_ALLOCATION',warehouse_id,v_prf FROM public.items WHERE id=v_asset2;
  INSERT INTO public.item_requests(id,item_id,request_type,requested_by,request_group_id,request_date,
    from_warehouse_id,target_warehouse_id,status,line_status,created_at,updated_at)
  SELECT gen_random_uuid(),id,'TRANSFER',v_user,v_group,now(),warehouse_id,warehouse_id,
    'PENDING','PENDING',now(),now() FROM public.items WHERE id=v_asset;
  INSERT INTO public.item_requests(id,item_id,request_type,requested_by,request_group_id,request_date,
    from_warehouse_id,target_warehouse_id,status,line_status,created_at,updated_at)
  SELECT gen_random_uuid(),id,'TRANSFER',v_user,v_group2,now(),warehouse_id,warehouse_id,
    'PENDING','PENDING',now(),now() FROM public.items WHERE id=v_asset2;
  UPDATE public.item_requests SET line_status='SENT' WHERE request_group_id=v_group;
  v_blocked:=false;
  BEGIN
    UPDATE public.item_requests SET line_status='SENT' WHERE request_group_id=v_group2;
  EXCEPTION WHEN OTHERS THEN v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Concurrent draft quota was not guarded'; END IF;
  UPDATE public.items SET status='IN_TRANSIT' WHERE id=v_asset;
  UPDATE public.transfer_request_groups SET status='IN_PROGRESS' WHERE id=v_group;
  PERFORM public.wr_reconcile_allocation_return(v_group,jsonb_build_array(v_asset),'BB-HOAN-TRA',v_user);
  IF NOT EXISTS (SELECT 1 FROM public.allocation_return_events WHERE group_id=v_group AND item_id=v_asset)
    OR NOT EXISTS (SELECT 1 FROM public.items WHERE id=v_asset AND status='IN_STOCK') THEN
    RAISE EXCEPTION 'Physical return reconciliation failed';
  END IF;
  RAISE NOTICE 'Receipt workflow checks passed';
END $$;
ROLLBACK;
