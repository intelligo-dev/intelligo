/**
 * A migration keeps the bytes it was first committed with.
 *
 * `intelligo migrate` knows an applied migration by the sha256 of its
 * file, the hash drizzle records. Change one byte of a migration a
 * database has already applied (a comment, a blank line, an added
 * `IF NOT EXISTS`) and that database's record matches no file: the next
 * `intelligo migrate` reads it as ahead of the checkout and refuses.
 * Nothing else notices, since the edited file still applies cleanly to
 * an empty database.
 *
 * So each migration's hash is written down beside this test when the
 * migration is added, and the file must keep matching it. A change to
 * the schema is a new migration, never an edit to an old one. The one
 * time a pin may change is for a migration no release has shipped yet:
 * update its line in `migration-hashes.json` in the same commit, and
 * say so in the pull request.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ROOT } from "./tree";

const MIGRATIONS = path.join(ROOT, "packages/core/src/db/migrations");

const pinned = JSON.parse(
  readFileSync(path.join(__dirname, "migration-hashes.json"), "utf8")
) as Record<string, string>;

const journal = (
  JSON.parse(
    readFileSync(path.join(MIGRATIONS, "meta/_journal.json"), "utf8")
  ) as { entries: Array<{ tag: string }> }
).entries.map((entry) => entry.tag);

/** The hash drizzle records: sha256 of the file as it is on disk. */
const hashOf = (tag: string) =>
  createHash("sha256")
    .update(readFileSync(path.join(MIGRATIONS, `${tag}.sql`)))
    .digest("hex");

describe("migration bytes", () => {
  it("pins every migration in the journal, and nothing else", () => {
    expect(Object.keys(pinned)).toEqual(journal);
  });

  it("finds each migration with the bytes it was added with", () => {
    const changed = journal.filter((tag) => hashOf(tag) !== pinned[tag]);

    expect(
      changed,
      "these migrations no longer match their pinned hash. A database that applied the old bytes would refuse to migrate: restore the file and put the change in a new migration"
    ).toEqual([]);
  });
});
