## What this pull request does

- [ ] Adds a seller profile: `sellers/<host>.md` (one file per seller)
- [ ] Regenerates `sellers/INDEX.md` and `sellers/index.json`
- [ ] Something else

## Seller profile checklist

- [ ] The filename is the lowercase host: `sellers/<host>.md`.
- [ ] Frontmatter has `host`, `name`, `category`, `website` and `added`.
- [ ] `docs`, `manifest` and `payTo` are included only when known; unknown fields are omitted or written `unknown`.
- [ ] The body is one line, says `self-declared`, and links the measured page:
      `https://402board.com/seller/<payTo, lower-cased>`.
- [ ] The endpoints table has at least one `Method | Path | Price` row.
- [ ] The endpoint I list answers HTTP **402** to a **GET** or **HEAD** request.
- [ ] I have the right to list this host.
- [ ] `node bin/check-seller-index.mjs --write` and `node bin/check-seller-index.mjs` pass locally.

Profiles are self-declared. This index is alphabetical, not a ranking, not a paid placement, and not a second
measured directory — [402board.com](https://402board.com/) measures sellers and keeps the ranking. An issue gets a
seller listed on 402board; a merged pull request makes the author a contributor to this repository.

If this pull request is not a seller profile, delete the checklist above and describe the change.
