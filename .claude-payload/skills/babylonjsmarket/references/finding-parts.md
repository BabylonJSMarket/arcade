# Finding and downloading parts with `bjs`

BabylonJS Market has ready-made components, example scenes and models. Many are free. Some cost cheddar, which the person bought or earned. Look here before you write a part from nothing.

Check your own project first: `ls src/components`.

## Setup

- `bjs whoami` says who is signed in.
- `bjs login` opens a browser, so a person must do it. If you have no terminal or browser, the person can set the `BJS_TOKEN` environment variable. It is used before the saved login. Never print it or write it to a file.
- **Say which project gets the files.** `bjs download` does not look at the folder you are in. It writes to the last project the person chose, which may be another game. Pass `--project .` every time, from this project's root. (`bjs use .` changes the person's default for good, so ask first.)
- If `bjs` is not installed, ask the person to install it from babylonjsmarket.com. Do not run an installer for them without asking.

## Look

```bash
bjs search health bar --limit 5 --json    # best matches by name, description and category
bjs search camera --free --json           # only free ones
bjs list --category input --json          # everything in one category
bjs list --owned --json                   # what this person already has
bjs info HealthBar --json                 # price, what it needs, its files, its guide
```

A name with an `@` belongs to another maker: `bjs info @handle/Name`.

`search`, `list` and `info` never spend anything. Read `info` before you download. It says what other parts come along and what they cost.

## Download

```bash
bjs download HealthBar --project . --dry-run --json   # the price and the files; changes nothing
bjs download HealthBar --project . --json
bjs download scene Movement --all --project . --json  # an example scene, with its components and models
```

- Components go in `src/components/<Name>/`, models and sounds in `public/`, scenes in `public/scenes/`.
- **It never replaces a file you already have.** To get a fresh copy of a component, delete its folder first. Your edits in it are lost, so ask.
- Parts it needs come too. A `.events.ts` file from a part you did not buy may come along. It holds only names and is free.
- Add `--no-open` to keep it from opening a browser.
- Then name the component in a scene. If it has an `adapter/` folder, restart `npm run dev`.

## Money

Nothing spends cheddar without a yes.

1. Run with `--dry-run --json`, or just run it. If it would cost something, `bjs` stops with exit code 5, the code `confirmation_required`, and the full price list.
2. Show the person what it costs, what they get, and their balance (`bjs cheddar`).
3. Only after they say yes, run it again with `--project . --yes --max-cost <the price you showed>`. If the price went up, it stops.

Never add `--yes` because a command failed without it. Free parts and parts they own need no `--yes`.

## Reading the answer

With `--json` there is exactly one JSON document on stdout. Notes for people go to stderr.

```json
{ "ok": true }
{ "ok": false, "error": { "code": "confirmation_required", "message": "..." } }
```

The first has more fields, which depend on the command. The second may have more inside `error`, such as the price list.

| Exit code | Means | What to do |
|---|---|---|
| 0 | done | |
| 1 | something else failed | read `error.message` |
| 2 | wrong use, or `no_project` | run the command with `--help`, or add `--project .` |
| 3 | not signed in, or a bad `BJS_TOKEN` | ask the person to run `bjs login` |
| 4 | not found | `bjs search` for the right name |
| 5 | would spend, or over `--max-cost` | show the price and ask |
| 6 | not enough cheddar | tell the person |
| 7 | the name fits more than one | use `@handle/Name` from the list |
| 8 | network or server trouble | try again later |

If a command here is missing, the installed `bjs` is old. Ask the person to run `bjs update`.

## After a download

1. Read its `<Name>.defs.ts` for the settings and its `.events.ts` for the names.
2. Older parts may break a rule in this skill. Fix those as you fit it in.
3. Run the loop: lint, test, `arcade play`, look.

## Sharing back

`bjs submit component <Name> --dry-run` checks a part against the market's rules and sends nothing. Without `--dry-run` it goes to a person for review. Only do that when asked.
