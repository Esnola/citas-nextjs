REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON users TO citas_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON accounts,sessions,verification_token,auth_rate_limits TO citas_app;
GRANT SELECT ON app_settings,resources,availability_rules,clinic_contacts TO citas_app;
GRANT SELECT,INSERT ON audit_events TO citas_app;
GRANT USAGE ON SEQUENCE users_id_seq,accounts_id_seq,sessions_id_seq,audit_events_id_seq TO citas_app;
-- No blanket default privileges: every future migration must explicitly grant the minimum.
REVOKE ALL ON schema_migrations FROM citas_app;
REVOKE CREATE ON SCHEMA public FROM citas_app;
