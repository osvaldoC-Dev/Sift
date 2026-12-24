-- Só para desenvolvimento e testes. Em produção, desfazer = restaurar uma cópia de segurança.
DROP TABLE idempotency, audit_entries, runs, proposal_meta, review_events, changes, log_entries, sources, contents, projects;
DROP FUNCTION sift_immutable(), sift_change_status_only(), sift_log_chain(), sift_audit_chain();
