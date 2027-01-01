-- Disposable PostgreSQL 17 fixture for JoyHeart revenue foundation tests.
-- No production data or credentials.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text
);
