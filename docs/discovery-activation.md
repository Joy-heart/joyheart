# Discovery launch gate

This is the safe activation procedure for a database owner. Do not run it as part of an application deploy, and do not expose it to members.

## What the flag is

`member_discovery` is a **global** switch, not a per-member setting.

| Piece | Where | Who can change it |
|---|---|---|
| Global launch gate | `private.joyheart_feature_flags` row `flag_key = 'member_discovery'` | Database owner only (`postgres` / SQL editor). `public`, `anon`, and `authenticated` have no privileges on the table. |
| Open check | `private.joyheart_discovery_is_open()` | Security definer. Execute is revoked from members. |
| Member opt-in | `public.member_discovery_preferences.discovery_enabled` | The member, through the existing compatibility settings save. |

`joyheart_discover_candidates` returns no rows when the global gate is closed. `joyheart_record_interaction` refuses likes and passes unless `private.joyheart_can_discover_pair` is true, which also requires the gate. The app must not bypass either function.

A member can enter `/discover` after saving a profile. That does not publish them or show unapproved photos. Other people appear only after the global gate is open **and** both members opted in and pass the existing mutual preference, block, and previous-decision checks.

## How to enable it later

Run this only after an explicit approval, as a role that owns `private`:

```sql
update private.joyheart_feature_flags
set enabled = true, updated_at = pg_catalog.now()
where flag_key = 'member_discovery';
```

Confirm:

```sql
select flag_key, enabled, updated_at
from private.joyheart_feature_flags
where flag_key = 'member_discovery';

select private.joyheart_discovery_is_open();
```

Both should report open. Members still need `discovery_enabled = true` and a mutually eligible counterpart before anyone appears.

To close discovery again, set `enabled` back to `false` on that same row. Do not drop the table or grant member access to it.
