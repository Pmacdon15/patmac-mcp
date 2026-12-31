-- Subscribers' own Vercel tokens, encrypted with AES-256-GCM under
-- TOKEN_ENCRYPTION_KEY (format v1.<iv>.<tag>.<ciphertext>, base64url).
-- lib/vercel-tokens.ts also runs this on first use, so applying it by hand
-- is optional.
create table if not exists vercel_tokens (
	user_id text primary key,
	token_ciphertext text not null,
	team_id text,
	token_label text,
	expires_at timestamptz,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);
