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

- References to nodes by id are updated. Canonical ids and hand-written unique ids do not change.
- New ids are derived from the old entity, so migrating two branches separately gives both the same ids.
- An interrupted run is completed by running the command again.
- Submitted drafts and revisions are history and keep the old ids.
- `DRAFT_OPEN`: submit the open draft first. Duplicate ids do not block `em submit`.
- `AMBIGUOUS_NODE_ID`: several nodes share an id that something refers to. Change those references to the canonical id, then run again.

### Expected `data`

```json
{
  "applied": false,
  "changeCount": 1,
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
