# em project migrate-ids

### Purpose

Replace the sequential ids that older versions created (`node_12`, `edge_7`, `proposal_003`), and any id shared by several entities after a Git merge.

Ids created by the current version are already unique across branches, so this is a one-time step for an existing project. Running it is optional unless `em validate` reports `EMV-002`.

### Syntax

```bash
em project migrate-ids [--apply]
```

Without `--apply`, the command only lists what would change.

### Behavior

- References to nodes by id are updated. Canonical ids and hand-written unique ids do not change, except an edge or proposal stored in a file not named after its id.
- New ids are derived from the old entity, so anything that is the same on two branches gets the same id on both. A node renamed or a link repointed on one branch gets a different id there. To avoid conflicts, migrate the main branch, merge it into the other branches, then run the command on each.
- References left over from an unmigrated branch are repaired when the node can be identified; the rest are listed as a warning.
- An interrupted run is completed by running the command again.
- Submitted drafts and revisions are history and keep the old ids.
- `DRAFT_OPEN`: submit the open draft first, including one that arrived by merging a branch. Duplicate ids do not block `em submit`.
- `WORKSPACE_FILE_INVALID`, `DUPLICATE_CANONICAL_ID`: nothing was written. Fix the file named in the error, then run again.
- `AMBIGUOUS_NODE_ID`: something refers to an id that several nodes have, or had before they were migrated. Nothing was written. Change those references to the canonical id in the files listed, then run again.

### Expected `data`

```json
{
  "applied": false,
  "changeCount": 1,
  "updatedRefCount": 0,
  "changes": [
    {
      "entityType": "node",
      "from": "node_12",
      "to": "node_4m2kq8v0c7xw1ztn5rjh",
      "label": "order.refund.cmd.create-refund"
    }
  ]
}
```
