-- Subscribers' own Clerk Platform API keys, encrypted with AES-256-GCM under
-- TOKEN_ENCRYPTION_KEY (the same v1.<iv>.<tag>.<ciphertext> format as
-- vercel_tokens). label holds only the workspace ID the key acts for.
-- lib/clerk-platform-keys.ts also runs this on first use, so applying it by
-- hand is optional.
create table if not exists clerk_platform_keys (
	user_id text primary key,
	key_ciphertext text not null,
	label text,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);
