# Dinnerboxd

A phone-first weekly dinner planner. Tap one button for the week's dinners, recipes and a shopping list for the shop you pick.
Rate what you cooked and it plans around your tastes. Photos for new recipes are found automatically.

- Runs entirely in the browser. Recipes, ratings and photos are stored on the phone.
- Uses your own Anthropic API key, pasted once in the Me tab and kept on that phone only.
  Set a monthly spend limit on the key in the Anthropic console.
- Installable: open the site in Chrome, then Add to Home screen.

## Updating
Edit `index.html` (or `shim.js`), bump `CACHE` in `sw.js`, commit and push. GitHub Pages republishes in a minute or two.

## Notes
- `seed.json` and `photos/` are the starting recipes. They are only used the first time the app opens on a phone.
- Photos are from Unsplash, free to use under the Unsplash licence.

## Family tab (optional)
Uses a free Supabase project. In Supabase: SQL editor, run:

```sql
create table activity (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  family text not null check (char_length(family) between 6 and 40),
  person text not null check (char_length(person) between 1 and 24),
  slug text not null, dish text not null,
  action text not null check (action in ('cooked','rated','loved','not again')),
  stars int check (stars between 1 and 5)
);
alter table activity enable row level security;
create policy "read" on activity for select using (true);
create policy "add" on activity for insert with check (true);
```

Then put the Project URL and anon public key into `config.js`.

## Background inventing (app can be closed)

1. Run `supabase/jobs.sql` in Supabase → SQL Editor.
2. Create an Edge Function called `invent` with the code in `supabase/functions/invent/index.ts`.
3. Add a secret `VAPID_PRIVATE` (the private half of the push key whose public half is `pushKey` in `config.js`).

Until the function exists, the app invents on the phone as before.
