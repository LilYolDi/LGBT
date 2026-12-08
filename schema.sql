
create table public.profiles (
  id bigint primary key,
  username text not null,
  name text not null,
  age integer not null check (age >= 18),
  city text not null,
  orientation text not null,
  looking_for text not null,
  bio text default '',
  photo_file_id text not null,
  created_at timestamptz default now()
);

create table public.likes (
  from_id bigint not null references public.profiles(id) on delete cascade,
  to_id bigint not null references public.profiles(id) on delete cascade,
  created_at timestamptz default now(),
  primary key (from_id, to_id),
  check (from_id <> to_id)
);

create table public.passes (
  from_id bigint not null references public.profiles(id) on delete cascade,
  to_id bigint not null references public.profiles(id) on delete cascade,
  primary key (from_id, to_id)
);

create table public.matches (
  user1 bigint not null references public.profiles(id) on delete cascade,
  user2 bigint not null references public.profiles(id) on delete cascade,
  created_at timestamptz default now(),
  primary key (user1, user2),
  check (user1 < user2)
);
